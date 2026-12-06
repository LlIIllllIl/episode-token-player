"use strict";

// v3 前端架构测试：Era 切换、Auth 401/429、动态流筛选与收藏、
// 企划馆 / Vault 12 星章、纯 DOM Markdown XSS 与语音分句。
// 通过 Vite SSR 直接加载真实 TypeScript store，避免旧测试的 VM 桩漂移。

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const CLIENT_ROOT = path.join(ROOT, "src/client");

const storageData = new Map();
const fakeStorage = {
  getItem(key) {
    return storageData.has(key) ? storageData.get(key) : null;
  },
  setItem(key, value) {
    storageData.set(key, String(value));
  },
  removeItem(key) {
    storageData.delete(key);
  },
  clear() {
    storageData.clear();
  },
  key(index) {
    return [...storageData.keys()][index] ?? null;
  },
  get length() {
    return storageData.size;
  },
};

function makeNode(nodeName) {
  return {
    nodeName,
    tagName: String(nodeName).toUpperCase(),
    type: nodeName === "#text" ? "text" : "element",
    children: [],
    attributes: {},
    textContent: "",
    append(...nodes) {
      for (const node of nodes) {
        if (!node) {
          continue;
        }
        if (node.isFragment) {
          this.children.push(...node.children);
        } else {
          this.children.push(node);
        }
      }
    },
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
  };
}

function installBrowserGlobals() {
  const bodyClasses = new Set();
  const meta = {
    attrs: {},
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    getAttribute(name) {
      return this.attrs[name] ?? null;
    },
  };
  const document = {
    documentElement: { dataset: {} },
    body: {
      classList: {
        toggle(name, force) {
          if (force) {
            bodyClasses.add(name);
          } else {
            bodyClasses.delete(name);
          }
        },
        contains(name) {
          return bodyClasses.has(name);
        },
      },
    },
    cookie: "",
    createDocumentFragment() {
      const fragment = makeNode("#fragment");
      fragment.isFragment = true;
      return fragment;
    },
    createElement(tagName) {
      return makeNode(tagName);
    },
    createTextNode(text) {
      const node = makeNode("#text");
      node.textContent = String(text);
      return node;
    },
    querySelector(selector) {
      return selector.includes("theme-color") ? meta : null;
    },
    querySelectorAll() {
      return [];
    },
    visibilityState: "visible",
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
  };
  const window = {
    location: {
      hash: "#/stage",
      pathname: "/",
      search: "",
      href: "https://starlight.local/",
    },
    history: { replaceState() {} },
    scrollY: 0,
    scrollTo() {},
    addEventListener() {},
    removeEventListener() {},
    matchMedia() {
      return { matches: false, addEventListener() {}, removeEventListener() {} };
    },
    setTimeout,
    clearTimeout,
  };

  globalThis.localStorage = fakeStorage;
  globalThis.document = document;
  globalThis.window = window;
  globalThis.requestAnimationFrame = (cb) => {
    cb(0);
    return 0;
  };
  return { document, bodyClasses, meta };
}

const browser = installBrowserGlobals();

let server;
let eraStore;
let sessionStore;
let authStore;
let journalStore;
let idolsStore;
let feedStore;
let concertStore;
let markdownService;
let speechService;
let fanContent;
let eraConfig;
let eraConsoleUtils;
let imageProcessor;
let urlUtils;
let feedRichText;
let routerStore;
let episodeDisplay;
let feedMediaPreload;
let libraryStore;
let playRequestStore;
let playerStore;

function resetJournal() {
  journalStore.journalState.value = journalStore.normalizeJournalState({});
  storageData.delete("etp-journal-v3");
}

function post(overrides = {}) {
  return {
    id: "post-1",
    idolId: "sulong",
    platform: "weibo",
    externalPostId: "m-1",
    authorHandle: "@silencetwang",
    authorName: "汪苏泷",
    authorAvatarUrl: "/assets/img/decor/sulong-mascot-v3.webp",
    textContent: "罗曼城的灯亮了",
    media: [],
    hashtags: ["罗曼城"],
    originalUrl: "https://example.com/post-1",
    locationLabel: "罗曼城",
    likeCount: 10,
    commentCount: 1,
    repostCount: 2,
    isPinned: false,
    sourceKind: "manual",
    publishedAt: Date.now() - 60000,
    fetchedAt: Date.now(),
    ...overrides,
  };
}

function walk(node, visit) {
  visit(node);
  for (const child of node.children || []) {
    walk(child, visit);
  }
}

test.before(async () => {
  const { createServer } = await import("vite");
  server = await createServer({
    root: CLIENT_ROOT,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    logLevel: "error",
  });
  eraStore = await server.ssrLoadModule("/stores/era.ts");
  sessionStore = await server.ssrLoadModule("/stores/session.ts");
  authStore = await server.ssrLoadModule("/stores/auth.ts");
  journalStore = await server.ssrLoadModule("/stores/journal.ts");
  idolsStore = await server.ssrLoadModule("/stores/idols.ts");
  feedStore = await server.ssrLoadModule("/stores/feed.ts");
  concertStore = await server.ssrLoadModule("/stores/concert.ts");
  markdownService = await server.ssrLoadModule("/services/markdown.ts");
  speechService = await server.ssrLoadModule("/services/speech.ts");
  fanContent = await server.ssrLoadModule("/config/fanContent.ts");
  eraConfig = await server.ssrLoadModule("/config/eras.ts");
  eraConsoleUtils = await server.ssrLoadModule("/utils/eraConsole.ts");
  imageProcessor = await server.ssrLoadModule("/services/imageProcessor.ts");
  urlUtils = await server.ssrLoadModule("/utils/url.ts");
  feedRichText = await server.ssrLoadModule("/services/feedRichText.ts");
  routerStore = await server.ssrLoadModule("/stores/router.ts");
  episodeDisplay = await server.ssrLoadModule("/utils/episodeDisplay.ts");
  feedMediaPreload = await server.ssrLoadModule("/services/feedMediaPreload.ts");
  libraryStore = await server.ssrLoadModule("/stores/library.ts");
  playRequestStore = await server.ssrLoadModule("/stores/playRequest.ts");
  playerStore = await server.ssrLoadModule("/stores/player.ts");
});

test.after(async () => {
  await server?.close();
});

test("v3 Era Token：4 套时代调色板完整且正文对比度达到 WCAG AA", () => {
  const css = fs.readFileSync(path.join(CLIENT_ROOT, "styles/tokens.css"), "utf8");
  const required = [
    "--bg-surface-1", "--bg-surface-2", "--ink-primary", "--ink-secondary",
    "--ink-muted", "--ink-on-accent", "--accent-primary", "--accent-secondary",
    "--accent-foil", "--border-hairline", "--border-strong", "--foil-gradient",
  ];
  const parseHex = (hex) => {
    const clean = String(hex).replace("#", "");
    return [0, 2, 4].map((index) => parseInt(clean.slice(index, index + 2), 16) / 255);
  };
  const luminance = (hex) => {
    const [r, g, b] = parseHex(hex).map((channel) => (
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    ));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (left, right) => {
    const [bright, dark] = [luminance(left), luminance(right)].sort((a, b) => b - a);
    return (bright + 0.05) / (dark + 0.05);
  };

  for (const eraId of eraConfig.ERA_ORDER) {
    const block = css.match(new RegExp(`\\[data-era="${eraId}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`));
    assert.ok(block, `${eraId} 必须定义 token 块`);
    const tokens = new Map();
    for (const line of block[1].split("\n")) {
      const match = line.match(/^\s*(--[\w-]+):\s*([^;]+);/);
      if (match) {
        tokens.set(match[1], match[2].trim());
      }
    }
    for (const token of required) {
      assert.ok(tokens.has(token), `${eraId} 缺少 ${token}`);
    }
    for (const ink of ["--ink-primary", "--ink-secondary", "--ink-muted"]) {
      const ratio = contrast(tokens.get(ink), tokens.get("--bg-surface-1"));
      assert.ok(ratio >= 4.5, `${eraId} ${ink} 对比度 ${ratio.toFixed(2)} 低于 4.5`);
    }
    const accentRatio = contrast(tokens.get("--ink-on-accent"), tokens.get("--accent-primary"));
    assert.ok(accentRatio >= 4.5, `${eraId} 强调色上的墨色对比度不足`);
  }
});

test("v3 Era 切换同步 data-era、theme-color 与纯净模式类", () => {
  for (const eraId of eraConfig.ERA_ORDER) {
    eraStore.setEra(eraId);
    assert.equal(eraStore.era.value, eraId);
    assert.equal(browser.document.documentElement.dataset.era, eraId);
    assert.equal(browser.meta.attrs.content, eraConfig.ERAS[eraId].themeColor);
    assert.equal(
      browser.bodyClasses.has("is-era-editorial"),
      eraId === "editorial",
      "editorial 必须切换浅色画报类",
    );
    assert.equal(JSON.parse(storageData.get("etp-prefs-v3")).era, eraId);
  }

  eraStore.setQuietMode(true);
  assert.equal(browser.bodyClasses.has("is-quiet-mode"), true);
  assert.equal(browser.bodyClasses.has("is-effects-muted"), true);
  assert.equal(JSON.parse(storageData.get("etp-prefs-v3")).quietMode, true);
  eraStore.setQuietMode(false);
  eraStore.setEra("starlight");
});

test("v3 Auth：401 清除本地暗号，429 保留暗号等待重试", async () => {
  const originalFetch = globalThis.fetch;
  const respond = (status, message) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get() { return null; } },
    async text() { return JSON.stringify({ message }); },
  });

  try {
    sessionStore.token.value = "stored-token";
    storageData.set("etp-player-token", "stored-token");
    globalThis.fetch = async () => respond(401, "暗号已失效");
    await authStore.boot();
    assert.equal(sessionStore.token.value, "");
    assert.equal(storageData.has("etp-player-token"), false);
    assert.equal(authStore.authStatus.value, "guest");
    assert.match(authStore.loginMessage.value.text, /暗号/);

    sessionStore.token.value = "stored-token";
    storageData.set("etp-player-token", "stored-token");
    globalThis.fetch = async () => respond(429, "请求过于频繁，请稍后再试");
    await authStore.boot();
    assert.equal(sessionStore.token.value, "stored-token");
    assert.equal(storageData.get("etp-player-token"), "stored-token");
    assert.equal(authStore.authStatus.value, "guest");
    assert.match(authStore.loginMessage.value.text, /频繁/);
  } finally {
    globalThis.fetch = originalFetch;
    sessionStore.token.value = "";
    storageData.delete("etp-player-token");
  }
});

test("v3 Auth：中文通行暗号明文输入并通过 URL 编码在 Bearer 头往返", async () => {
  const authViewSource = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/auth/AuthGateView.tsx"),
    "utf8",
  );
  assert.match(authViewSource, /type="text"/, "通行暗号输入框必须是明文 text 以支持中文输入法");
  assert.doesNotMatch(authViewSource, /type:\s*"password"|type="password"/, "通行暗号不得使用 password 阻断中文输入");

  const { getBearerToken } = require("../src/server/utils/auth");
  const originalFetch = globalThis.fetch;
  let capturedAuth = "";
  try {
    globalThis.fetch = async (_url, init) => {
      capturedAuth = String(init?.headers?.authorization || init?.headers?.Authorization || "");
      return {
        ok: true,
        status: 200,
        headers: { get() { return null; } },
        async text() { return JSON.stringify({ ok: true, aiChatEnabled: false }); },
      };
    };
    const ok = await authStore.login("清晨与星光");
    assert.equal(ok, true);
    assert.equal(capturedAuth, `Bearer ${encodeURIComponent("清晨与星光")}`);
    assert.equal(getBearerToken({ headers: { authorization: capturedAuth } }), "清晨与星光");
  } finally {
    globalThis.fetch = originalFetch;
    sessionStore.token.value = "";
    storageData.delete("etp-player-token");
  }
});

test("v3 动态流：偶像 / 平台 / 关键词筛选与空库空态", () => {
  resetJournal();
  idolsStore.activeIdolId.value = "all";
  feedStore.feedPlatform.value = "all";
  feedStore.feedKeywordQuery.value = "";
  feedStore.feedPosts.value = [
    post({ id: "a", idolId: "sulong", platform: "weibo", textContent: "罗曼城后台日记" }),
    post({ id: "b", idolId: "pangbao", platform: "instagram", textContent: "圣所星海" }),
    post({ id: "c", idolId: "sulong", platform: "instagram", textContent: "十万伏特彩排" }),
  ];
  feedStore.feedLoaded.value = true;
  feedStore.feedTotalStored.value = 3;

  assert.equal(feedStore.feedDisplayPosts.value.length, 3);
  idolsStore.activeIdolId.value = "sulong";
  assert.deepEqual(feedStore.feedDisplayPosts.value.map((item) => item.id), ["a", "c"]);
  feedStore.feedPlatform.value = "instagram";
  assert.deepEqual(feedStore.feedDisplayPosts.value.map((item) => item.id), ["c"]);
  feedStore.feedPlatform.value = "all";
  feedStore.feedKeywordQuery.value = "彩排";
  assert.deepEqual(feedStore.feedDisplayPosts.value.map((item) => item.id), ["c"]);
  feedStore.feedKeywordQuery.value = "圣所";
  assert.equal(feedStore.feedDisplayPosts.value.length, 0);

  // 动态库非空但筛选无结果：必须显示空态，不能回退任何示例数据。
  idolsStore.activeIdolId.value = "all";
  feedStore.feedKeywordQuery.value = "不存在的筛选词";
  assert.equal(feedStore.feedDisplayPosts.value.length, 0);

  // 动态库为空时同样保持空态，示例动态预览已彻底移除。
  feedStore.feedKeywordQuery.value = "";
  feedStore.feedPosts.value = [];
  feedStore.feedTotalStored.value = 0;
  feedStore.feedLoaded.value = true;
  assert.equal(feedStore.feedDisplayPosts.value.length, 0);
  assert.equal("feedMode" in feedStore, false, "动态流不应再有 mock/real 模式开关");
  assert.equal("feedUsingPreview" in feedStore, false, "动态流不应再有示例预览状态");
  assert.equal(
    fs.existsSync(path.join(CLIENT_ROOT, "config/mockFeed.ts")),
    false,
    "示例动态数据文件必须移除",
  );
  feedStore.resetFeed();
});

test("v3 动态流：发给 AI 热聊会解锁追星手账家星章", () => {
  resetJournal();
  assert.equal(journalStore.unlockedBadgeIds.value.includes("feed-collector"), false);
  feedStore.openFeedChat(post({ id: "chat-1" }));
  assert.equal(journalStore.unlockedBadgeIds.value.includes("feed-collector"), true);
  feedStore.resetFeed();
});

test("v3 订阅源：保存返回订阅源对象，单源同步把 sourceId 传给 POST /api/idol-feed/sync", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  const respond = (payload) => ({
    ok: true,
    status: 200,
    headers: { get() { return null; } },
    async text() { return JSON.stringify(payload); },
  });
  const sourceItem = {
    id: "src-1",
    idolId: "sulong",
    platform: "youtube",
    name: "汪苏泷 · YouTube",
    feedUrl: "https://www.youtube.com/feeds/videos.xml?channel_id=UC-test",
    format: "atom",
    enabled: true,
    lastSyncedAt: null,
    lastStatus: "idle",
    lastError: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  try {
    globalThis.fetch = async (url, init) => {
      calls.push({
        url: String(url),
        method: init?.method || "GET",
        body: init?.body ? JSON.parse(init.body) : null,
      });
      if (String(url) === "/api/idol-feed/sync") {
        return respond({
          ok: true,
          results: [{ sourceId: "src-1", status: "ok", fetched: 3, upserted: 2, skipped: 1 }],
        });
      }
      if (String(url) === "/api/idol-feed/sources") {
        // PUT 保存返回单条 item，GET 列表返回 items。
        return respond(init?.method === "PUT" ? { item: sourceItem } : { items: [sourceItem] });
      }
      if (String(url).startsWith("/api/idol-feed?")) {
        return respond({ items: [], nextCursor: null, totalStored: 0 });
      }
      return respond({ ok: true });
    };

    const saved = await feedStore.saveFeedSource({
      idolId: "sulong",
      platform: "youtube",
      name: "汪苏泷 · YouTube",
      feedUrl: sourceItem.feedUrl,
      format: "atom",
      enabled: true,
    });
    assert.equal(saved?.id, "src-1", "saveFeedSource 必须返回保存后的订阅源对象");

    const singleOk = await feedStore.syncFeedSources(saved.id);
    assert.equal(singleOk, true, "同步成功时应返回 true");
    const singleSync = calls.find((call) => call.url === "/api/idol-feed/sync");
    assert.equal(singleSync.method, "POST");
    assert.deepEqual(singleSync.body, { sourceId: "src-1" });

    const allOk = await feedStore.syncFeedSources();
    assert.equal(allOk, true);
    const allSync = calls.filter((call) => call.url === "/api/idol-feed/sync").at(-1);
    assert.deepEqual(allSync.body, {}, "不传 sourceId 时同步全部启用源");

    globalThis.fetch = async (url) => {
      if (String(url) === "/api/idol-feed/sync") {
        return respond({
          ok: true,
          results: [{ sourceId: "src-1", status: "error", fetched: 0, upserted: 0, error: "HTTP 502" }],
        });
      }
      if (String(url) === "/api/idol-feed/sources") {
        return respond({ items: [sourceItem] });
      }
      return respond({ items: [], nextCursor: null, totalStored: 0 });
    };
    const failedOk = await feedStore.syncFeedSources(saved.id);
    assert.equal(failedOk, false, "同步返回 error 状态时应返回 false");
  } finally {
    globalThis.fetch = originalFetch;
    feedStore.resetFeed();
  }
});

test("v3 订阅源：保存失败时返回后端原因供表单内联展示", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: false,
      status: 400,
      headers: { get() { return null; } },
      async text() { return JSON.stringify({ message: "订阅源地址不允许指向本机或内网" }); },
    });
    const result = await feedStore.saveFeedSourceWithError({
      idolId: "sulong",
      platform: "weibo",
      name: "自建 RSS",
      feedUrl: "http://127.0.0.1:3306/feed.xml",
      format: "rss",
      enabled: true,
    });
    assert.equal(result.source, null);
    assert.match(result.error, /本机或内网/, "必须透出后端失败原因");

    const sheet = fs.readFileSync(
      path.join(CLIENT_ROOT, "components/feed/FeedManageSheet.tsx"),
      "utf8",
    );
    assert.match(sheet, /saveFeedSourceWithError/);
    assert.match(sheet, /setSourceMessage\(error \|\| "保存订阅源失败"\)/);
  } finally {
    globalThis.fetch = originalFetch;
    feedStore.resetFeed();
  }
});

test("v3 订阅源：更新已有源时按 id 原地替换，新增源追加到末尾", async () => {
  const originalFetch = globalThis.fetch;
  const respond = (payload) => ({
    ok: true,
    status: 200,
    headers: { get() { return null; } },
    async text() { return JSON.stringify(payload); },
  });
  const baseSource = (id, name) => ({
    id,
    idolId: "sulong",
    platform: "weibo",
    name,
    feedUrl: `https://feeds.example/${id}.xml`,
    format: "rss",
    enabled: true,
    lastSyncedAt: null,
    lastStatus: "idle",
    lastError: "",
  });

  try {
    feedStore.feedSources.value = [
      baseSource("a", "源 A"),
      baseSource("b", "源 B"),
      baseSource("c", "源 C"),
    ];
    globalThis.fetch = async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      if (String(url) === "/api/idol-feed/sources") {
        const id = body.id || "d";
        return respond({ item: { ...baseSource(id, body.name || id), ...body } });
      }
      return respond({ ok: true });
    };

    const updated = await feedStore.saveFeedSourceWithError({
      id: "b",
      idolId: "sulong",
      platform: "weibo",
      name: "源 B 改名",
      feedUrl: "https://feeds.example/b.xml",
      format: "rss",
      enabled: true,
    });
    assert.equal(updated.source?.name, "源 B 改名");
    assert.deepEqual(
      feedStore.feedSources.value.map((source) => source.id),
      ["a", "b", "c"],
      "编辑已有源必须原地替换，不能把行移到列表末尾",
    );
    assert.equal(feedStore.feedSources.value[1].name, "源 B 改名");

    const created = await feedStore.saveFeedSourceWithError({
      idolId: "sulong",
      platform: "weibo",
      name: "源 D",
      feedUrl: "https://feeds.example/d.xml",
      format: "rss",
      enabled: true,
    });
    assert.equal(created.source?.id, "d");
    assert.deepEqual(
      feedStore.feedSources.value.map((source) => source.id),
      ["a", "b", "c", "d"],
      "新增源只能追加到列表末尾",
    );
  } finally {
    globalThis.fetch = originalFetch;
    feedStore.resetFeed();
  }
});

test("v3 收藏动态：保留订阅源 id 与名称，展示名优先使用订阅源配置", () => {
  resetJournal();
  feedStore.resetFeed();
  const rssPost = post({
    id: "saved-rss-1",
    sourceKind: "rss",
    sourceId: "src-9",
    sourceName: "汪苏泷 · 微博 RSS",
  });

  const state = journalStore.normalizeJournalState({
    savedFeedPosts: [{ ...rssPost, savedAt: Date.now() }],
  });
  assert.equal(state.savedFeedPosts.length, 1);
  assert.equal(state.savedFeedPosts[0].sourceId, "src-9");
  assert.equal(state.savedFeedPosts[0].sourceName, "汪苏泷 · 微博 RSS");

  assert.equal(feedStore.toggleFeedSaved(rssPost), true);
  assert.equal(journalStore.savedFeedPosts.value[0].sourceId, "src-9");
  assert.equal(journalStore.savedFeedPosts.value[0].sourceName, "汪苏泷 · 微博 RSS");
  assert.equal(
    feedStore.feedPostDisplayName(journalStore.savedFeedPosts.value[0]),
    "汪苏泷 · 微博 RSS",
    "收藏卡片应展示订阅源名称而非偶像名",
  );

  const tabSource = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/library/SavedFeedTab.tsx"),
    "utf8",
  );
  assert.match(tabSource, /feedPostDisplayName\(post\)/, "收藏卡片必须统一使用 feedPostDisplayName");
  assert.doesNotMatch(tabSource, /findIdol\(post\.idolId\)/, "不得再直接回退到偶像名");

  resetJournal();
  feedStore.resetFeed();
});

test("v3 订阅源：Feed 地址输入不再使用 type=url，新增保存后自动单源同步", () => {
  const source = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/feed/FeedManageSheet.tsx"),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /field-label">Feed 地址<\/span>[\s\S]{0,400}type="url"/,
    "Feed 地址不得使用原生 type=url",
  );
  assert.match(source, /inputMode="url"/, "Feed 地址需保留移动端 url 键盘");
  assert.match(source, /syncFeedSources\(saved\.id\)/, "新增订阅源保存后必须自动同步该源");
  assert.match(source, /saved\.enabled === true/, "已停用的订阅源保存后不得被动触发同步");
  assert.match(source, /existing\.format !== saved\.format/, "格式变化也应触发单源同步");
  assert.match(source, /disabled=\{Boolean\(editingSourceId\)\}/, "编辑态需锁定偶像与平台下拉");
  assert.match(source, /切换偶像或平台请删除后重建/, "编辑态需提示删除后重建");
  assert.match(source, /请先启用订阅源再同步/, "停用源的刷新按钮需给出禁用原因");
  assert.match(source, /SOURCE_PLATFORM_LABELS/, "未填名称时应按偶像名 · 平台标签补全");
  assert.match(source, /必须以 http:\/\/ 或 https:\/\/ 开头/, "提交前需给出协议校验提示");
  const toggleHandler = source.match(/const handleToggleSource = [\s\S]*?\n  \};/);
  assert.ok(toggleHandler, "应能定位启停订阅源的处理函数");
  assert.doesNotMatch(toggleHandler[0], /syncFeedSources/, "启停订阅源不得触发同步");

  const singleSyncHandler = source.match(/const handleSyncSource = [\s\S]*?\n  \};/);
  assert.ok(singleSyncHandler, "每个订阅源应提供独立的刷新处理函数");
  assert.match(singleSyncHandler[0], /syncFeedSources\(id\)/, "单源刷新只能同步当前订阅源");
  assert.match(source, /aria-label=\{`刷新订阅源 \$\{source\.name\}`\}/, "刷新按钮需带可访问名称");
  assert.match(source, /class="feed-manage-form feed-source-form"/, "添加 / 编辑表单应置顶并使用独立样式");
  assert.match(source, /handleAddSource/, "添加入口应固定在列表上方");
});

test("sync-idol-feed.sh：中文 Token 走 curl 配置且同步失败时非零退出", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "etp-feed-sync-"));
  const binDir = path.join(tempRoot, "bin");
  const captureFile = path.join(tempRoot, "curl-stdin.txt");
  const curlPath = path.join(binDir, "curl");
  fs.mkdirSync(binDir);
  fs.writeFileSync(
    curlPath,
    `#!/bin/sh
cat > "${captureFile}"
printf '%s' "\${FAKE_CURL_RESPONSE}"
exit "\${FAKE_CURL_STATUS:-0}"
`,
  );
  fs.chmodSync(curlPath, 0o755);

  const runScript = (response, status = 0) => spawnSync(
    "bash",
    [path.join(ROOT, "scripts/sync-idol-feed.sh")],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        APP_DIR: tempRoot,
        ENV_FILE: path.join(tempRoot, ".runtime.env"),
        PLAYER_TOKEN: "中文 token",
        HOST: "::1",
        PORT: "18082",
        NODE_BIN: process.execPath,
        PATH: `${binDir}${path.delimiter}${process.env.PATH || ""}`,
        FAKE_CURL_RESPONSE: response,
        FAKE_CURL_STATUS: String(status),
      },
    },
  );

  try {
    const ok = runScript(JSON.stringify({
      ok: true,
      results: [{ sourceId: "src-1", status: "ok", fetched: 1, upserted: 1 }],
    }));
    assert.equal(ok.status, 0, ok.stderr);
    const config = fs.readFileSync(captureFile, "utf8");
    assert.match(
      config,
      /Authorization: Bearer %E4%B8%AD%E6%96%87%20token/,
      "中文 Token 必须按 encodeURIComponent 规则编码",
    );
    assert.match(
      config,
      /url = "http:\/\/\[::1\]:18082\/api\/idol-feed\/sync"/,
      "裸 IPv6 地址必须自动加方括号",
    );
    assert.match(ok.stdout, /"status":"ok"/, "接口响应 JSON 应打印到标准输出");

    // 环境变量未注入时（本地手动执行），必须通过 node + dotenv 读取 .runtime.env。
    const envFile = path.join(tempRoot, ".runtime.env");
    fs.writeFileSync(envFile, "PLAYER_TOKEN=本地 token\nHOST=::1\nPORT=18082\n");
    const fromFileEnv = {
      ...process.env,
      APP_DIR: ROOT,
      ENV_FILE: envFile,
      NODE_BIN: process.execPath,
      PATH: `${binDir}${path.delimiter}${process.env.PATH || ""}`,
      FAKE_CURL_RESPONSE: JSON.stringify({ ok: true, results: [] }),
      FAKE_CURL_STATUS: "0",
    };
    delete fromFileEnv.PLAYER_TOKEN;
    delete fromFileEnv.HOST;
    delete fromFileEnv.PORT;
    const fromFile = spawnSync(
      "bash",
      [path.join(ROOT, "scripts/sync-idol-feed.sh")],
      { encoding: "utf8", env: fromFileEnv },
    );
    assert.equal(fromFile.status, 0, fromFile.stderr);
    const fileConfig = fs.readFileSync(captureFile, "utf8");
    assert.match(
      fileConfig,
      /Authorization: Bearer %E6%9C%AC%E5%9C%B0%20token/,
      ".runtime.env 中的中文 Token 也必须编码后写入 curl 配置",
    );
    assert.match(fileConfig, /^url = /, "curl 配置流必须从 url 开始");
    assert.doesNotMatch(
      fileConfig,
      /injected env|dotenv/,
      "dotenv 的提示信息不得混入 curl 配置流",
    );

    const failed = runScript(JSON.stringify({
      ok: true,
      results: [{ sourceId: "src-1", status: "error", error: "HTTP 502" }],
    }));
    assert.notEqual(failed.status, 0, "任一订阅源同步失败时必须非零退出");
    assert.match(failed.stderr, /src-1/);
    assert.match(failed.stderr, /HTTP 502/);

    // 缺少 PLAYER_TOKEN 时必须在调用 curl 之前以退出码 1 失败。
    fs.rmSync(captureFile, { force: true });
    const missingTokenEnv = {
      ...process.env,
      APP_DIR: tempRoot,
      ENV_FILE: path.join(tempRoot, "missing.env"),
      NODE_BIN: process.execPath,
      PATH: `${binDir}${path.delimiter}${process.env.PATH || ""}`,
      FAKE_CURL_RESPONSE: "",
      FAKE_CURL_STATUS: "0",
    };
    delete missingTokenEnv.PLAYER_TOKEN;
    const missingToken = spawnSync(
      "bash",
      [path.join(ROOT, "scripts/sync-idol-feed.sh")],
      { encoding: "utf8", env: missingTokenEnv },
    );
    assert.equal(missingToken.status, 1, "缺少 Token 时必须直接以 1 退出");
    assert.match(missingToken.stderr, /PLAYER_TOKEN 未配置/);
    assert.equal(fs.existsSync(captureFile), false, "配置生成失败时不得调用 curl");
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("v3 EraConsole：游客隐藏管理入口，登录后恢复全部能力", () => {
  assert.deepEqual(eraConsoleUtils.eraConsoleCapabilities("guest"), {
    canManageSources: false,
    canConfigureIdols: false,
    canLogout: false,
    showGuestHint: true,
  });
  assert.deepEqual(eraConsoleUtils.eraConsoleCapabilities("authenticated"), {
    canManageSources: true,
    canConfigureIdols: true,
    canLogout: true,
    showGuestHint: false,
  });
});

test("v3 外链白名单：只放行 http/https，拒绝脚本与本地协议", () => {
  assert.equal(urlUtils.safeExternalUrl(" https://example.com/post-1 "), "https://example.com/post-1");
  assert.equal(urlUtils.safeExternalUrl("http://example.com/a?b=1"), "http://example.com/a?b=1");
  for (const unsafe of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "https://user:pass@example.com/post",
    "file:///etc/passwd",
    "/relative/path",
    "",
    null,
  ]) {
    assert.equal(urlUtils.safeExternalUrl(unsafe), "", `应拒绝 ${String(unsafe)}`);
  }
});

test("v3 星光签日期解析支持完整年份与 MM-DD 两种格式", () => {
  assert.deepEqual(concertStore.parseMonthDay("2026-12-20"), { month: 12, day: 20 });
  assert.deepEqual(concertStore.parseMonthDay("09-17"), { month: 9, day: 17 });
  assert.deepEqual(concertStore.parseMonthDay("2026-09-17"), { month: 9, day: 17 });
  assert.equal(concertStore.parseMonthDay("13-01"), null);
  assert.equal(concertStore.parseMonthDay("2026-00-10"), null);
  assert.equal(concertStore.parseMonthDay("0917"), null);
  assert.equal(concertStore.parseMonthDay(""), null);
});

test("v3 图片压缩参数与后端 1568px / 1MB 上限保持一致", () => {
  assert.equal(imageProcessor.MAX_IMAGE_DIMENSION, 1568);
  assert.deepEqual(imageProcessor.JPEG_QUALITY_STEPS, [0.82, 0.68, 0.55]);
});

test("v3 rawResponse 非 2xx 会抛出带状态码和服务端文案的错误", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    headers: { get(name) { return name === "retry-after" ? "12" : null; } },
    async text() { return JSON.stringify({ message: "尝试次数过多，请稍后再试" }); },
  });
  try {
    await assert.rejects(
      sessionStore.apiRequest("/api/idol-feed/ingest", { rawResponse: true, method: "POST" }),
      (error) => {
        assert.equal(error.name, "ApiError");
        assert.equal(error.message, "尝试次数过多，请稍后再试");
        assert.equal(error.statusCode, 429);
        assert.equal(error.retryAfterSeconds, 12);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("v3 动态流：点赞持久化、收藏进手账并解锁追星手账家", () => {
  resetJournal();
  const first = post({ id: "save-1" });
  assert.equal(feedStore.toggleFeedLike(first), true);
  assert.equal(feedStore.isFeedLiked("save-1"), true);
  assert.equal(feedStore.feedLikeCount(first), 11);
  assert.deepEqual(JSON.parse(storageData.get("etp-liked-feed-v3")), ["save-1"]);
  assert.equal(feedStore.toggleFeedLike(first), false);
  assert.equal(feedStore.isFeedLiked("save-1"), false);

  assert.equal(feedStore.toggleFeedSaved(first), true);
  assert.equal(feedStore.toggleFeedSaved(post({ id: "save-2" })), true);
  assert.equal(journalStore.unlockedBadgeIds.value.includes("feed-collector"), false);
  assert.equal(feedStore.toggleFeedSaved(post({ id: "save-3" })), true);
  assert.equal(journalStore.savedFeedPosts.value.length, 3);
  assert.equal(journalStore.isFeedPostSaved("save-1"), true);
  assert.equal(journalStore.unlockedBadgeIds.value.includes("feed-collector"), true);
  assert.match(storageData.get("etp-journal-v3"), /save-3/);
  assert.equal(feedStore.toggleFeedSaved(first), false);
  assert.equal(journalStore.savedFeedPosts.value.length, 2);
});

test("v3 企划馆 / Vault：12 枚星章定义与灯牌、拆签、票根、书签解锁", () => {
  resetJournal();
  const ids = fanContent.BADGE_DEFINITIONS.map((badge) => badge.id);
  assert.equal(ids.length, 12);
  assert.equal(new Set(ids).size, 12);
  for (const badge of ["led-banner", "daily-oracle", "ticket-crafter", "high-energy-note"]) {
    assert.ok(ids.includes(badge), `应包含新星章 ${badge}`);
  }

  concertStore.openLedBanner("星海举牌");
  concertStore.drawOracle();
  for (let index = 1; index <= 5; index += 1) {
    journalStore.issueTicket({
      detailUrl: `https://example.com/drama-${index}`,
      dramaName: `测试剧 ${index}`,
      episodeNumber: 1,
      episodeTitle: "第 1 集",
      mood: "volt",
      silent: true,
    });
  }
  for (let index = 0; index < 3; index += 1) {
    journalStore.addEpisodeBookmark({
      detailUrl: "https://example.com/high-energy",
      episodeNumber: 1,
      episodeTitle: "第 1 集",
      seconds: 60 + index * 30,
      mood: "volt",
    });
  }
  assert.equal(
    journalStore.unlockedBadgeIds.value.includes("high-energy-note"),
    true,
    "第 3 个高能书签应立即解锁高能记事本，无需等待其他操作",
  );
  journalStore.recordHeat(30);
  journalStore.recordLyricBestStreak(5);
  journalStore.appendDanmaku({
    id: "danmaku-test",
    text: "星光不散场",
    color: "pink",
    createdAt: Date.now(),
    mine: true,
  });
  journalStore.noteSearchEasterEgg("0917");
  for (const id of ["vault-1", "vault-2", "vault-3"]) {
    feedStore.toggleFeedSaved(post({ id }));
  }

  const unlocked = new Set(journalStore.unlockedBadgeIds.value);
  for (const badge of [
    "led-banner", "daily-oracle", "ticket-crafter", "high-energy-note",
    "lightstick-wave", "lyric-master", "star-code", "feed-collector",
  ]) {
    assert.ok(unlocked.has(badge), `应解锁 ${badge}`);
  }
  assert.equal(journalStore.journalState.value.heat, 30);
  assert.equal(journalStore.journalState.value.danmaku[0].text, "星光不散场");
});

test("v3 Vault 密信与歌词选项乱序仍能正确作答", () => {
  resetJournal();
  assert.equal(concertStore.submitVaultSecret("NOPE").ok, false);
  const accepted = concertStore.submitVaultSecret("SANCTUARY");
  assert.equal(accepted.ok, true);
  assert.match(accepted.message, /圣所|Miracle|JJ20/);
  assert.equal(storageData.get("etp-vault-secret-v3"), "SANCTUARY");
  assert.ok(journalStore.unlockedBadgeIds.value.includes("star-code"));

  const pool = concertStore.lyricPool.value;
  assert.ok(pool.length >= 20, "歌词题库至少 20 题");
  const answers = new Set();
  for (const question of pool) {
    const source = fanContent.LYRIC_QUESTIONS.find((entry) => entry.id === question.id);
    assert.ok(source, `题库必须来自官方配置：${question.id}`);
    assert.equal(
      question.options[question.answerIndex],
      source.options[source.answerIndex],
      `${question.id} 乱序后必须保留正确选项`,
    );
    answers.add(question.answerIndex);
  }
  assert.ok(answers.size > 1, "正确选项不能永远固定在 A 位");

  const current = concertStore.currentLyricQuestion.value;
  assert.equal(concertStore.answerLyric(current.answerIndex), true);
  concertStore.advanceLyric();
  assert.notEqual(concertStore.currentLyricQuestion.value.id, current.id);
});

test("v3 Markdown：恶意 HTML / on* 属性 / javascript 链接只作为文本渲染", () => {
  const malicious = [
    "<img src=x onerror=window.__xss=1>",
    "<script>alert(1)</script>",
    "[恶意链接](javascript:alert(1))",
    "**粗体** 与 `代码`",
    "> 引用\n- 列表",
  ].join("\n\n");
  const fragment = markdownService.renderMarkdown(malicious);
  const tags = new Set();
  let text = "";
  walk(fragment, (node) => {
    if (node.type === "text") {
      text += node.textContent;
      return;
    }
    tags.add(node.nodeName);
    for (const attribute of Object.keys(node.attributes)) {
      assert.equal(attribute.startsWith("on"), false, `不允许事件属性 ${attribute}`);
    }
    if (node.nodeName === "a") {
      assert.match(node.href, /^https?:\/\//);
    }
  });

  for (const forbidden of ["script", "img", "iframe", "object", "embed"]) {
    assert.equal(tags.has(forbidden), false, `不允许渲染 ${forbidden}`);
  }
  for (const allowed of ["p", "strong", "code", "blockquote", "ul", "li"]) {
    assert.ok(tags.has(allowed), `应保留安全结构 ${allowed}`);
  }
  assert.match(text, /<img src=x onerror=window\.__xss=1>/, "恶意标签必须作为纯文本保留");
  assert.equal(globalThis.__xss, undefined);
});

test("v3 Web Speech：长回复按句读切分且每段不超上限", () => {
  const longText = [
    "今晚的罗曼城亮灯了。",
    "圣所的星海也准备好了！",
    "如果剧情走到高能反转那一集，记得把心跳留给双宝。",
    "这一句故意写得很长很长，用来验证没有标点时也会在最大字符数以内被安全切开并且不会丢字。",
  ].join("");
  const chunks = speechService.splitSpeechChunks(longText, 30);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 30, `分句超长：${chunk.length}`);
    assert.ok(chunk.length > 0);
  }
  assert.equal(chunks.join("").replace(/\s+/g, ""), longText.replace(/\s+/g, ""));

  const markdownSource = "# 标题\n**高甜** [链接](https://example.com)\n```js\ncode\n```";
  const plain = speechService.toSpeechText(markdownSource);
  assert.doesNotMatch(plain, /[#*`[\]]/);
  assert.match(plain, /高甜/);
});

test("v3 工程红线：无 innerHTML / @legacy，hls 与 ticketPoster 保持动态导入", () => {
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
        files.push(full);
      }
    }
  };
  visit(CLIENT_ROOT);

  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const relative = path.relative(ROOT, file);
    assert.equal(source.includes("@legacy"), false, `${relative} 不得引用 @legacy`);
    assert.equal(source.includes("innerHTML"), false, `${relative} 不得使用 innerHTML`);
    assert.equal(source.includes("dangerouslySetInnerHTML"), false, `${relative} 不得使用 dangerouslySetInnerHTML`);
  }

  const videoEngine = fs.readFileSync(path.join(CLIENT_ROOT, "media/videoEngine.ts"), "utf8");
  assert.match(videoEngine, /await import\("hls\.js"\)/);
  assert.doesNotMatch(videoEngine, /from "hls\.js"/);

  const concertStore = fs.readFileSync(path.join(CLIENT_ROOT, "stores/concert.ts"), "utf8");
  assert.match(concertStore, /await import\("\.\.\/services\/ticketPoster"\)/);
  const ticketsTab = fs.readFileSync(path.join(CLIENT_ROOT, "components/library/JournalTicketsTab.tsx"), "utf8");
  assert.match(ticketsTab, /await import\("\.\.\/\.\.\/services\/ticketPoster"\)/);
});

test("v3 富文本：块级与行内解析覆盖链接、排版、话题与提及", () => {
  const { parseFeedRichText, parseFeedInline } = feedRichText;
  const source = [
    "今晚看直播 https://example.com/live。记得带灯牌",
    "",
    "> 引用 **高甜** 片段",
    "",
    "- 第一项",
    "- 第二项",
    "",
    "1. 开场",
    "2. 安可",
    "",
    "---",
    "",
    "#罗曼城# 与 @汪苏泷 还有 foo@bar.com 以及 `code` 和 *斜体* 与 [官网](https://example.com)",
  ].join("\n");

  const blocks = parseFeedRichText(source);
  assert.deepEqual(
    blocks.map((block) => block.type),
    ["paragraph", "quote", "list", "list", "hr", "paragraph"],
  );

  const firstLine = parseFeedInline(blocks[0].lines[0]);
  const firstLink = firstLine.find((node) => node.type === "link");
  assert.equal(firstLink.href, "https://example.com/live", "裸链必须剥离尾部中文标点");
  assert.equal(
    firstLine.some((node) => node.type === "text" && node.value.includes("https://")),
    false,
    "裸链不应残留为纯文本",
  );
  assert.equal(
    firstLine.some((node) => node.type === "text" && node.value.includes("。记得带灯牌")),
    true,
    "句读标点必须留在正文",
  );

  const quoteInline = parseFeedInline(blocks[1].lines[0]);
  const strong = quoteInline.find((node) => node.type === "strong");
  assert.ok(strong, "引用中的 **加粗** 必须解析为 strong");
  assert.equal(strong.children.map((node) => node.value).join(""), "高甜");

  assert.deepEqual(blocks[2], { type: "list", ordered: false, start: 1, items: ["第一项", "第二项"] });
  assert.deepEqual(blocks[3], { type: "list", ordered: true, start: 1, items: ["开场", "安可"] });

  const richInline = parseFeedInline(blocks[5].lines[0]);
  assert.deepEqual(
    richInline.filter((node) => node.type === "tag").map((node) => node.value),
    ["罗曼城"],
  );
  assert.deepEqual(
    richInline.filter((node) => node.type === "mention").map((node) => node.value),
    ["汪苏泷"],
    "邮箱 foo@bar.com 不得误判为提及",
  );
  assert.equal(richInline.some((node) => node.type === "code" && node.value === "code"), true);
  const em = richInline.find((node) => node.type === "em");
  assert.ok(em, "*斜体* 必须解析为 em");
  assert.equal(em.children.map((node) => node.value).join(""), "斜体");
  const mdLink = richInline.find((node) => node.type === "link");
  assert.deepEqual(
    { href: mdLink.href, label: mdLink.label },
    { href: "https://example.com", label: "官网" },
  );
});

test("v3 富文本：恶意 HTML 与危险协议只作为纯文本", () => {
  const { parseFeedRichText, parseFeedInline } = feedRichText;
  const source = '<script>alert(1)</script> <img src=x onerror=alert(1)> [坏链](javascript:alert(1)) https://example.com/ok';
  const blocks = parseFeedRichText(source);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, "paragraph");

  const nodes = parseFeedInline(blocks[0].lines[0]);
  const links = nodes.filter((node) => node.type === "link");
  assert.equal(links.length, 1, "只允许安全裸链生成链接");
  assert.equal(links[0].href, "https://example.com/ok");

  const text = nodes.filter((node) => node.type === "text").map((node) => node.value).join("");
  assert.match(text, /<script>alert\(1\)<\/script>/, "脚本标签必须原样作为文本");
  assert.match(text, /<img src=x onerror=alert\(1\)>/, "恶意图片标签必须原样作为文本");
  assert.match(text, /\[坏链\]\(javascript:alert\(1\)\)/, "危险协议链接必须降级为纯文本");

  for (const unsafe of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "https://user:pass@example.com/x",
  ]) {
    const inline = parseFeedInline(`[x](${unsafe})`);
    assert.equal(
      inline.some((node) => node.type === "link"),
      false,
      `不得为 ${unsafe} 生成链接`,
    );
  }
});

test("v3 富文本：plainFeedSummary 折叠链接与轻量标记", () => {
  const summary = feedRichText.plainFeedSummary(
    "[官网](https://example.com) **今晚** *高甜* `code`\n> 引用\n- 列表\n1、第一\n---",
  );
  assert.equal(summary, "官网 今晚 高甜 code 引用 列表 第一");
  assert.doesNotMatch(summary, /\*\*|\*|`|^>|\n/);
});

test("v3 富文本：时间轴与 Lightbox 接入安全富文本，画报卡只用纯文本摘要", () => {
  const timeline = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/feed/FeedTimelineCard.tsx"),
    "utf8",
  );
  const lightbox = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/feed/MediaLightbox.tsx"),
    "utf8",
  );
  const richText = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/feed/FeedRichText.tsx"),
    "utf8",
  );
  const lookbook = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/feed/FeedLookbookCard.tsx"),
    "utf8",
  );
  const teaser = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/stage/FeedTeaserStrip.tsx"),
    "utf8",
  );

  assert.match(timeline, /<FeedRichText\b/, "时间轴卡片必须使用 FeedRichText");
  assert.match(timeline, /onTagClick=\{setFeedQuery\}/, "话题点击必须回填动态筛选");
  assert.match(timeline, /split\("\\n"\)\.length > 5/, "长文判断必须考虑换行数");
  assert.match(lightbox, /<FeedRichText\b/, "Lightbox 正文与引语必须使用 FeedRichText");
  assert.match(lightbox, /setActiveFeedVideo\(null\)/, "打开 Lightbox 需收起内联视频");

  assert.match(richText, /target="_blank"/, "外链必须新窗口打开");
  assert.match(richText, /rel="noopener noreferrer nofollow"/, "外链必须带安全 rel");
  assert.match(richText, /event\.stopPropagation\(\)/, "链接与话题点击必须阻止冒泡");
  assert.match(richText, /<button[\s\S]*?feed-rich-tag/, "传入 onTagClick 时话题渲染为按钮");
  assert.doesNotMatch(richText, /dangerouslySetInnerHTML|innerHTML/);

  assert.match(lookbook, /plainFeedSummary\(post\.textContent\)/);
  assert.match(teaser, /plainFeedSummary\(post\.textContent\)/);
  const openButton = lookbook.match(/<button[\s\S]*?<\/button>/);
  assert.ok(openButton, "画报卡应保留打开按钮");
  assert.doesNotMatch(openButton[0], /<a\b/, "按钮内不得嵌套链接");
  assert.doesNotMatch(openButton[0], /FeedRichText/, "按钮内不得渲染富文本链接");
});

test("v3 内联视频：activeFeedVideoKey 单实例互斥且 resetFeed 清空", () => {
  // 路由离开动态流时会主动清空内联视频，本测试先切到 feed 路由再验证互斥。
  routerStore.route.value = "feed";
  feedStore.setActiveFeedVideo("post-a-media-0");
  assert.equal(feedStore.activeFeedVideoKey.value, "post-a-media-0");
  feedStore.setActiveFeedVideo("post-b-media-1");
  assert.equal(feedStore.activeFeedVideoKey.value, "post-b-media-1", "新视频必须顶掉旧视频");
  feedStore.setActiveFeedVideo(null);
  assert.equal(feedStore.activeFeedVideoKey.value, null);
  feedStore.setActiveFeedVideo("post-c-media-0");
  feedStore.resetFeed();
  assert.equal(feedStore.activeFeedVideoKey.value, null, "resetFeed 必须清空内联视频");

  const mediaSource = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/feed/FeedMedia.tsx"),
    "utf8",
  );
  assert.match(mediaSource, /activeFeedVideoKey\.value === videoKey/);
  assert.match(mediaSource, /setActiveFeedVideo\(videoKey \|\| null\)/);
  routerStore.route.value = "stage";
  const timeline = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/feed/FeedTimelineCard.tsx"),
    "utf8",
  );
  assert.match(timeline, /videoKey=\{`\$\{post\.id\}-media-\$\{index\}`\}/);
});

test("v3 性能红线：移除大面积模糊动画与内联播放器 backdrop-filter", () => {
  const read = (relative) => fs.readFileSync(path.join(CLIENT_ROOT, relative), "utf8");

  const surfaces = read("styles/surfaces.css");
  assert.doesNotMatch(surfaces, /blur\(48px\)/, "光柱不得保留 48px 高斯模糊");
  assert.doesNotMatch(surfaces, /beam-sway/, "光柱不得保留永动旋转动画");

  const navigation = read("styles/navigation.css");
  assert.doesNotMatch(navigation, /orb-pulse/, "悬浮球不得动画 box-shadow");
  assert.match(navigation, /\.topbar\s*\{[^}]*backdrop-filter:\s*blur\(10px\)/);
  assert.match(navigation, /\.tabbar\s*\{[^}]*backdrop-filter:\s*blur\(10px\)/);

  const stage = read("styles/stage.css");
  assert.doesNotMatch(stage, /\.stage-hero::before\s*\{[^}]*filter:\s*blur/, "Hero 光晕不得使用 blur");
  assert.match(stage, /\.stage-search\s*\{[^}]*backdrop-filter:\s*blur\(10px\)/);

  const feedCss = read("styles/feed.css");
  for (const selector of [".feed-video-play", ".feed-video-badge", ".feed-lookbook-platform"]) {
    const escaped = selector.replace(/\./g, "\\.");
    const block = feedCss.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`));
    assert.ok(block, `${selector} 必须存在`);
    assert.doesNotMatch(block[0], /backdrop-filter/, `${selector} 不得使用 backdrop-filter`);
  }
  assert.match(feedCss, /\.feed-card\s*\{[^}]*content-visibility:\s*auto/);
  assert.match(feedCss, /\.feed-lookbook-card\s*\{[^}]*content-visibility:\s*auto/);
  assert.match(feedCss, /\.feed-card-text\.is-clamped\s*\{[^}]*mask-image/);
  assert.doesNotMatch(feedCss, /\.feed-card-text\.is-clamped\s*\{[^}]*-webkit-line-clamp/);

  const canvas = read("components/layout/StageBackdropCanvas.tsx");
  assert.match(canvas, /Math\.min\(MAX_DPR, window\.devicePixelRatio \|\| 1\)/);
  assert.doesNotMatch(canvas, /particles\.filter|bursts\.filter/, "粒子回收不得新建数组");
});

test("v3 移动端防横向溢出与浮层层叠：Toast/公告走 body Portal，星光厅网格可收缩", () => {
  const read = (relative) => fs.readFileSync(path.join(CLIENT_ROOT, relative), "utf8");

  const toastHost = read("components/primitives/ToastHost.tsx");
  assert.match(toastHost, /createPortal\(host, document\.body\)/, "Toast 必须 Portal 到 body");
  const announcement = read("components/announcement/UpdateAnnouncementModal.tsx");
  assert.match(
    announcement,
    /createPortal\(layer, document\.body\)/,
    "更新公告必须 Portal 到 body",
  );

  const tokens = read("styles/tokens.css");
  const zIndex = (name) => {
    const match = tokens.match(new RegExp(`--${name}:\\s*(\\d+)`));
    assert.ok(match, `缺少 --${name}`);
    return Number(match[1]);
  };
  assert.ok(zIndex("z-sheet") < zIndex("z-modal"), "modal 必须高于 sheet");
  assert.ok(zIndex("z-modal") < zIndex("z-nested-modal"), "nested-modal 必须高于 modal");
  assert.ok(zIndex("z-nested-modal") < zIndex("z-confirm"), "confirm 必须高于 nested-modal");
  assert.ok(zIndex("z-confirm") < zIndex("z-toast"), "toast 必须高于 confirm");

  const reset = read("styles/reset.css");
  assert.match(reset, /html,\s*body\s*\{[^}]*overflow-x:\s*clip/, "html/body 需裁剪横向溢出");
  assert.doesNotMatch(reset, /body\s*\{[^}]*overflow-x:\s*hidden/, "不得再用 hidden 破坏 sticky");

  const navigation = read("styles/navigation.css");
  assert.match(
    navigation,
    /\.view-container\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)[^}]*min-width:\s*0/,
    ".view-container 必须使用可收缩网格",
  );

  const stage = read("styles/stage.css");
  for (const selector of [".stage-home", ".stage-section"]) {
    const escaped = selector.replace(/\./g, "\\.");
    assert.match(
      stage,
      new RegExp(`${escaped}\\s*\\{[^}]*grid-template-columns:\\s*minmax\\(0,\\s*1fr\\)`),
      `${selector} 必须使用 minmax(0, 1fr)`,
    );
  }
  assert.match(stage, /\.stage-view\s*\{[^}]*overflow-x:\s*clip/);
  assert.match(
    stage,
    /\.stage-hero-cast\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
  );
  assert.match(stage, /\.feed-teaser-card\s*\{[^}]*overflow:\s*hidden/);
  assert.match(stage, /\.feed-teaser-text\s*\{[^}]*overflow-wrap:\s*anywhere/);

  const confirm = read("components/primitives/ConfirmSheet.tsx");
  assert.match(confirm, /tier="confirm"/, "确认框需独立于 nested 层级");
  const primitives = read("styles/primitives.css");
  assert.match(
    primitives,
    /\.sheet-layer\.is-confirm\s*\{[^}]*z-index:\s*var\(--z-confirm\)/,
  );
  assert.match(primitives, /\.toast\s*>\s*span:last-child\s*\{[^}]*overflow-wrap:\s*anywhere/);
});

test("v3 选集展示：综艺长标题自动切换宽卡片，并兜底超长集号防溢出", () => {
  const varietyList = [
    { index: 0, number: 1, title: "20260905回顾篇" },
    { index: 1, number: 2, title: "20261001先导片" },
    { index: 2, number: 20261010, title: "20261010上" },
    { index: 3, number: 4, title: "20261017二指禅" },
  ];
  const dramaList = [
    { index: 0, number: 1, title: "第01集" },
    { index: 1, number: 2, title: "第02集" },
    { index: 2, number: 3, title: "第03集" },
    { index: 3, number: 4, title: "第04集" },
    { index: 4, number: 5, title: "第05集完结" },
  ];

  assert.equal(episodeDisplay.shouldUseTitledLayout(varietyList), true, "综艺日期标题列表应使用宽卡片布局");
  assert.equal(episodeDisplay.shouldUseTitledLayout(dramaList), false, "常规剧集列表应保持紧凑数字网格");
  assert.equal(episodeDisplay.displayEpisodeIndex({ index: 2, number: 20261010 }), 3, "超过 9999 的异常集号必须回退为顺位");
  assert.equal(episodeDisplay.displayEpisodeIndex({ index: 2, number: 12 }), 12);
  assert.equal(episodeDisplay.isPureEpisodeTitle("第01集"), true);
  assert.equal(episodeDisplay.isPureEpisodeTitle("20261010上"), false);
  assert.equal(episodeDisplay.stripEpisodePrefix("第01集 初遇"), "初遇");

  const panelSource = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/player/EpisodePanel.tsx"),
    "utf8",
  );
  assert.match(panelSource, /shouldUseTitledLayout\(list\)/, "选集面板需启用长标题自动切换");
  assert.match(panelSource, /episode-grid\$\{titledLayout \? " is-titled" : ""\}/);
  assert.match(panelSource, /episode-chip-label/);

  const playerCss = fs.readFileSync(path.join(CLIENT_ROOT, "styles/player.css"), "utf8");
  assert.match(playerCss, /\.episode-grid\.is-titled\s*\{[^}]*minmax\(138px,\s*1fr\)/);
  assert.match(playerCss, /\.episode-chip\s*\{[^}]*min-width:\s*0[^}]*overflow:\s*hidden/);
  assert.match(playerCss, /\.episode-chip-number\s*\{[^}]*text-overflow:\s*ellipsis/);
});

test("v3 巡演倒计时：默认为空列表，支持精确到分钟添加、庆典判定、持久化与删除", () => {
  resetJournal();
  assert.equal(concertStore.milestones.value.length, 0, "默认不应注入内置倒计时数据");

  assert.equal(concertStore.addMilestoneFromDate("非法日期", "2027-02-30T19:30"), false);
  assert.equal(concertStore.addMilestoneFromDate("非法分钟", "2027-09-17T25:00"), false);
  assert.equal(concertStore.addMilestoneFromDate("空时间", ""), false);

  assert.equal(concertStore.addMilestoneFromDate("十万伏特 · 北京站", "2027-09-17T19:30"), true);
  assert.equal(concertStore.addMilestoneFromDate("国庆加场", "2027-10-01"), true);
  const items = concertStore.milestones.value;
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "十万伏特 · 北京站");
  assert.equal(items[0].dateText, "2027.09.17 19:30");
  assert.equal(items[0].targetAt, new Date(2027, 8, 17, 19, 30, 0, 0).getTime());
  assert.equal(items[1].dateText, "2027.10.01");

  const oneMinuteBefore = new Date(2027, 8, 17, 19, 29, 0, 0).getTime();
  assert.equal(
    concertStore.isMilestoneCelebration(items[0], oneMinuteBefore),
    false,
    "同日但未到目标分钟前应继续倒计时，不得提前进入庆典态",
  );
  assert.deepEqual(concertStore.milestoneCountdown(items[0].targetAt, oneMinuteBefore), {
    days: 0,
    hours: 0,
    minutes: 1,
    seconds: 0,
  });
  assert.equal(
    concertStore.isMilestoneCelebration(items[0], items[0].targetAt),
    true,
    "到达目标分钟后应进入庆典态",
  );

  const exported = journalStore.buildJournalExport();
  resetJournal();
  assert.equal(concertStore.milestones.value.length, 0);
  const imported = journalStore.importJournalJson(exported);
  assert.equal(imported.ok, true);
  assert.equal(concertStore.milestones.value.length, 2);
  assert.equal(concertStore.milestones.value[0].dateText, "2027.09.17 19:30");

  for (const item of [...concertStore.milestones.value]) {
    concertStore.removeMilestone(item.id);
  }
  assert.equal(concertStore.milestones.value.length, 0, "删除全部倒计时后列表应清空");

  const componentSource = fs.readFileSync(
    path.join(CLIENT_ROOT, "components/concert/MilestoneCountdown.tsx"),
    "utf8",
  );
  assert.match(componentSource, /type="datetime-local"/, "添加站次表单应支持精确到分钟的日期时间选择");
  assert.match(componentSource, /step=\{60\}/, "日期时间选择器步进应精确到分钟");
  assert.match(componentSource, /class="milestone-remove"/, "每张倒计时卡片都应渲染删除按钮");
  assert.doesNotMatch(componentSource, /restoreDefaultMilestones/, "移除默认数据后不应保留恢复默认入口");
});

test("v3 动态流：多图失败占位卡保持画廊宽度与比例，不被压成细条", () => {
  const feedCss = fs.readFileSync(path.join(CLIENT_ROOT, "styles/feed.css"), "utf8");
  const gallery = feedCss.match(
    /\.feed-media-grid\.is-gallery\s*>\s*\.feed-media\.is-fallback\s*\{([^}]*)\}/,
  );
  assert.ok(gallery, "画廊失败占位卡必须有自己的尺寸规则");
  assert.match(gallery[1], /flex:\s*0 0 74%/);
  assert.match(gallery[1], /aspect-ratio:\s*4\s*\/\s*3/);
  assert.match(gallery[1], /scroll-snap-align:\s*start/);
  assert.match(gallery[1], /min-width:\s*0/);

  const single = feedCss.match(
    /\.feed-media-grid\.is-single\s*>\s*\.feed-media\.is-fallback\s*\{([^}]*)\}/,
  );
  assert.ok(single, "单图失败占位卡必须保持 4:3");
  assert.match(single[1], /aspect-ratio:\s*4\s*\/\s*3/);

  const grid = feedCss.match(
    /\.feed-media-grid\.is-grid\s*>\s*\.feed-media\.is-fallback\s*\{([^}]*)\}/,
  );
  assert.ok(grid, "网格失败占位卡必须保持 1:1");
  assert.match(grid[1], /aspect-ratio:\s*1\s*\/\s*1/);
});

test("v3 宽屏桌面端适配：顶栏导航、剧场分栏、弹窗抽屉与音量状态", () => {
  const read = (relative) => fs.readFileSync(path.join(CLIENT_ROOT, relative), "utf8");

  const tokens = read("styles/tokens.css");
  assert.match(tokens, /--desktop-max-width:\s*1280px/);
  assert.match(tokens, /--player-max-width:\s*1480px/);

  const topbar = read("components/layout/TopBar.tsx");
  assert.match(topbar, /class="topbar-nav"/, "顶栏需提供桌面端主导航");
  assert.match(topbar, /NAV_TABS/);

  const navigation = read("styles/navigation.css");
  assert.match(navigation, /@media\s*\(min-width:\s*768px\)/);
  assert.match(navigation, /\.topbar-nav\s*\{[\s\S]*display:\s*inline-flex/);
  assert.match(navigation, /\.tabbar\s*\{[\s\S]*display:\s*none/);

  const primitives = read("styles/primitives.css");
  assert.match(primitives, /@media\s*\(min-width:\s*768px\)[\s\S]*\.sheet-handle-area\s*\{\s*display:\s*none;/);

  const chatCss = read("styles/chat.css");
  assert.match(chatCss, /@media\s*\(min-width:\s*900px\)[\s\S]*\.sheet-layer:has\(\.mascot-chat-sheet\)/);

  const feedCss = read("styles/feed.css");
  assert.match(feedCss, /\.feed-view\.is-timeline[\s\S]*grid-template-columns:/);
  assert.match(feedCss, /\.feed-lightbox-panel[\s\S]*grid-template-columns:/);

  const playerView = read("components/player/PlayerView.tsx");
  assert.match(playerView, /player-workspace/);
  assert.match(playerView, /player-sidebar/);
  assert.match(playerView, /player-layout-btn/);

  const playerCss = read("styles/player.css");
  assert.match(playerCss, /@media\s*\(min-width:\s*1080px\)[\s\S]*\.player-workspace/);
  assert.match(playerCss, /\.player-workspace\.is-theater-wide/);

  const playerStoreSource = read("stores/player.ts");
  assert.match(playerStoreSource, /export function toggleMute\(/);
  assert.match(playerStoreSource, /export function setPlayerVolume\(/);
});

test("v3 视觉与架构回归：恒暗舞台令牌、统一 Vault 星章墙、按路由 CSS 拆包与续播条解耦", () => {
  const read = (relative) => fs.readFileSync(path.join(CLIENT_ROOT, relative), "utf8");

  const tokens = read("styles/tokens.css");
  for (const token of ["--stage-surface", "--stage-ink-primary", "--stage-ink-secondary", "--stage-accent-foil"]) {
    assert.ok(tokens.includes(token), `tokens.css 必须定义恒暗舞台令牌 ${token}`);
  }

  const concertCss = read("styles/concert.css");
  assert.match(concertCss, /\.oracle-wish\s*\{[^}]*color:\s*var\(--stage-ink-primary\)/);
  assert.match(concertCss, /\.lightstick-tap-copy strong\s*\{[^}]*color:\s*var\(--stage-ink-primary\)/);

  const appSource = read("App.tsx");
  const concertView = read("components/concert/ConcertHallView.tsx");
  const journalTab = read("components/library/JournalTicketsTab.tsx");
  assert.equal(fs.existsSync(path.join(CLIENT_ROOT, "components/concert/TheVaultSheet.tsx")), false, "秘密金库弹窗组件应已移除");
  assert.equal(fs.existsSync(path.join(CLIENT_ROOT, "components/primitives/VaultBadgeGrid.tsx")), false, "星章墙组件应已移除");
  assert.doesNotMatch(appSource, /TheVaultSheet/);
  assert.doesNotMatch(concertView, /openVault|金库/);
  assert.doesNotMatch(journalTab, /VaultBadgeGrid|星章墙|秘密金库/);

  const indexCss = read("styles/index.css");
  for (const splitFile of ["feed.css", "concert.css", "player.css", "library.css", "chat.css"]) {
    assert.equal(indexCss.includes(splitFile), false, `index.css 不应全量同步引入 ${splitFile}`);
    const cssText = read(`styles/${splitFile}`);
    assert.match(cssText, /@layer views\s*\{/, `${splitFile} 必须包裹在 @layer views 中保持层叠顺序`);
  }

  const surface = read("components/player/TheaterVideoSurface.tsx");
  const playerView = read("components/player/PlayerView.tsx");
  assert.doesNotMatch(surface, /<ResumePrompt\b/, "续播提示不得叠压视频控制栏");
  assert.match(playerView, /<ResumePrompt\b/, "续播提示应在视频画布下方独立渲染");

  const savedTab = read("components/library/SavedFeedTab.tsx");
  assert.doesNotMatch(savedTab, /点亮爱心/, "收藏空态文案不得误导用户去点点赞爱心");
});

test("v3 动态流网络容错：订阅源拉取失败保留已有列表并可重试，全量同步具备独立超时预算与图片优先级", async () => {
  feedStore.resetFeed();
  feedStore.feedSources.value = [
    {
      id: "src-keep",
      idolId: "sulong",
      platform: "weibo",
      name: "保留源",
      feedUrl: "https://feeds.example/keep.xml",
      format: "rss",
      enabled: true,
      lastSyncedAt: null,
      lastStatus: "ok",
      lastError: "",
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new DOMException("请求超时", "TimeoutError");
  };
  try {
    await feedStore.loadFeedSources({ force: true });
    assert.equal(feedStore.feedSources.value.length, 1, "瞬时超时不得清空已加载的订阅源列表");
    assert.equal(feedStore.feedSources.value[0].id, "src-keep");
    assert.match(feedStore.feedSourcesError.value, /超时/);
  } finally {
    globalThis.fetch = originalFetch;
    feedStore.resetFeed();
  }

  const read = (relative) => fs.readFileSync(path.join(CLIENT_ROOT, relative), "utf8");
  const feedStoreSource = read("stores/feed.ts");
  assert.match(feedStoreSource, /timeoutMs:\s*sourceId\s*\?\s*SINGLE_SOURCE_SYNC_TIMEOUT_MS\s*:\s*ALL_SOURCES_SYNC_TIMEOUT_MS/);
  assert.match(feedStoreSource, /feedAbortController/);
  assert.match(feedStoreSource, /sourceAbortController/);

  const mediaSource = read("components/feed/FeedMedia.tsx");
  assert.match(mediaSource, /preferFullRes/);
  assert.match(mediaSource, /fetchPriority=\{eager \? "high" : "low"\}/);
  assert.match(mediaSource, /点击重试/);

  const lightboxSource = read("components/feed/MediaLightbox.tsx");
  assert.match(lightboxSource, /preferFullRes/);

  const manageSource = read("components/feed/FeedManageSheet.tsx");
  assert.match(manageSource, /feedSourcesError\.value/);
});

test("v3 动态流大图看图：点开自动加载原图、缩略图无感占位与相邻原图预加载", () => {
  feedMediaPreload.resetFeedMediaPreloadCache();

  const weiboPhoto = {
    type: "image",
    thumbUrl: "/api/idol-feed/media-proxy?url=orj480-1&sig=aaa",
    url: "/api/idol-feed/media-proxy?url=mw2000-1&sig=ccc",
  };

  // 列表态优先缩略图，回退顺序 thumb -> full。
  const cardPlan = feedMediaPreload.resolveFeedImagePlan(weiboPhoto, { preferFullRes: false });
  assert.deepEqual(cardPlan.candidates, [weiboPhoto.thumbUrl, weiboPhoto.url]);
  assert.equal(cardPlan.placeholderSrc, "");

  // 灯箱点开直接加载原图 url；缩略图未加载过时不发冗余双请求占位。
  const coldLightboxPlan = feedMediaPreload.resolveFeedImagePlan(weiboPhoto, { preferFullRes: true });
  assert.deepEqual(coldLightboxPlan.candidates, [weiboPhoto.url, weiboPhoto.thumbUrl]);
  assert.equal(coldLightboxPlan.primarySrc, weiboPhoto.url);
  assert.equal(coldLightboxPlan.placeholderSrc, "", "未加载过缩略图时不得额外触发缩略图请求");

  // 缩略图已在列表载入后，灯箱切图立刻拿它做零开销底图占位。
  feedMediaPreload.markImageLoaded(weiboPhoto.thumbUrl);
  const warmThumbPlan = feedMediaPreload.resolveFeedImagePlan(weiboPhoto, { preferFullRes: true });
  assert.equal(warmThumbPlan.primarySrc, weiboPhoto.url);
  assert.equal(warmThumbPlan.placeholderSrc, weiboPhoto.thumbUrl);

  // 相邻索引计算：单图不预取、双图去重、多图按 next -> prev -> next2 顺序环绕。
  assert.deepEqual(feedMediaPreload.getLightboxNeighborIndexes(1, 0, true), []);
  assert.deepEqual(feedMediaPreload.getLightboxNeighborIndexes(2, 0, true), [1]);
  assert.deepEqual(feedMediaPreload.getLightboxNeighborIndexes(5, 0, false), [1, 4]);
  assert.deepEqual(feedMediaPreload.getLightboxNeighborIndexes(5, 0, true), [1, 4, 2]);
  assert.deepEqual(feedMediaPreload.getLightboxNeighborIndexes(5, 4, true), [0, 3, 1]);

  // 模拟浏览器 Image 构造函数，验证相邻原图预加载、已加载去重与 LRU 数量上限。
  const originalImage = globalThis.Image;
  const createdImages = [];
  globalThis.Image = class FakeImage {
    constructor() {
      this.decoding = "";
      this.referrerPolicy = "";
      this.onload = null;
      this.onerror = null;
      this._src = "";
      createdImages.push(this);
    }
    set src(value) {
      this._src = value;
    }
    get src() {
      return this._src;
    }
    decode() {
      return Promise.resolve();
    }
  };
  try {
    feedMediaPreload.resetFeedMediaPreloadCache();
    const gallery = [0, 1, 2, 3].map((idx) => ({
      type: "image",
      thumbUrl: `/thumb-${idx}.jpg`,
      url: `/full-${idx}.jpg`,
    }));
    const queued = feedMediaPreload.preloadFeedLightboxNeighbors(gallery, 0, { includeSecondNext: true });
    assert.deepEqual(queued, ["/full-1.jpg", "/full-3.jpg", "/full-2.jpg"]);
    assert.deepEqual(createdImages.map((img) => img.src), ["/full-1.jpg", "/full-3.jpg", "/full-2.jpg"]);
    assert.equal(createdImages[0].referrerPolicy, "no-referrer");

    // 触发 onload 后自动记为已加载；重复调用不重复建 Image。
    createdImages[0].onload();
    assert.equal(feedMediaPreload.isImageLoaded("/full-1.jpg"), true);
    feedMediaPreload.preloadFeedLightboxNeighbors(gallery, 0, { includeSecondNext: true });
    assert.equal(createdImages.length, 3, "已在预加载队列中的图片不得重复请求");

    // 超过 MAX_PRELOADED_IMAGES 时自动淘汰最旧引用，内存有界。
    for (let i = 0; i < feedMediaPreload.MAX_PRELOADED_IMAGES + 6; i += 1) {
      feedMediaPreload.preloadImage(`/extra-${i}.jpg`);
    }
    assert.equal(feedMediaPreload.getPreloadedImageCount(), feedMediaPreload.MAX_PRELOADED_IMAGES);
  } finally {
    globalThis.Image = originalImage;
    feedMediaPreload.resetFeedMediaPreloadCache();
  }

  const read = (relative) => fs.readFileSync(path.join(CLIENT_ROOT, relative), "utf8");
  const lightboxSource = read("components/feed/MediaLightbox.tsx");
  assert.match(lightboxSource, /preloadFeedLightboxNeighbors/);
  assert.doesNotMatch(lightboxSource, /查看原图|feed-lightbox-original|forceOriginal/);

  const mediaSource = read("components/feed/FeedMedia.tsx");
  assert.match(mediaSource, /feed-media-progressive/);
  assert.match(mediaSource, /markImageLoaded/);

  const feedCss = read("styles/feed.css");
  assert.match(feedCss, /\.feed-lightbox-stage\s+\.feed-media-progressive/);
  assert.doesNotMatch(feedCss, /\.feed-lightbox-original/);
});

test("v3 圣所 / SANCTUARY 文案、主题与双担灯牌/电子票联动", () => {
  idolsStore.resetIdols();
  const sanctuaryEra = eraStore.eraOptions.find((item) => item.id === "sanctuary");
  assert.ok(sanctuaryEra, "应存在 sanctuary Era 主题");
  assert.equal(sanctuaryEra.name, "圣所星海");
  assert.equal(sanctuaryEra.englishName, "SANCTUARY · JJ20");

  // 灯牌预置口号应交替聚合双担口号，避免只展示首位偶像而埋没圣所文案。
  const slogans = concertStore.ledBannerSlogansForIdols();
  assert.ok(slogans.length >= 4);
  assert.equal(slogans[0].idolId, "sulong");
  assert.equal(slogans[1].idolId, "pangbao");
  assert.match(slogans[1].text, /圣所/);
  assert.equal(new Set(slogans.map((item) => item.text)).size, slogans.length);

  // 荧光棒不同模式打开全屏灯牌时应带入对应口号。
  assert.match(concertStore.defaultLedSloganForMode("volt"), /十万伏特/);
  assert.match(concertStore.defaultLedSloganForMode("sanctuary"), /圣所/);
  assert.match(concertStore.defaultLedSloganForMode("duo"), /双担|×/);

  // 3D 烫金电子票默认巡演主题随勾选偶像动态切换。
  const prevForgeIds = [...concertStore.forgeIdolIds.value];
  const prevForgeTagline = concertStore.forgeTagline.value;
  try {
    concertStore.forgeTagline.value = "";
    concertStore.forgeIdolIds.value = ["sulong", "pangbao"];
    const dualTicket = concertStore.buildForgeTicket();
    assert.equal(dualTicket.episodeTitle, "罗曼城 × 圣所 · 星光盛典");

    concertStore.forgeIdolIds.value = ["pangbao"];
    const pangbaoTicket = concertStore.buildForgeTicket();
    assert.equal(pangbaoTicket.episodeTitle, "圣所 · JJ20");
    assert.equal(pangbaoTicket.mood, "coffee");

    concertStore.forgeIdolIds.value = ["sulong"];
    const sulongTicket = concertStore.buildForgeTicket();
    assert.equal(sulongTicket.episodeTitle, "十万伏特 · 罗曼城");
    assert.equal(sulongTicket.mood, "volt");
  } finally {
    concertStore.forgeIdolIds.value = prevForgeIds;
    concertStore.forgeTagline.value = prevForgeTagline;
  }

  // 核验门面、顶栏、控台与票根组件的圣所 / SANCTUARY 文案落位。
  const read = (relative) => fs.readFileSync(path.join(CLIENT_ROOT, relative), "utf8");
  assert.match(read("components/auth/AuthGateView.tsx"), /STARLIGHT SANCTUARY/);
  assert.match(read("components/auth/AuthGateView.tsx"), /idol\.theme\.eraName/);
  assert.match(read("components/auth/AuthGateView.tsx"), /SANCTUARY · PRIVATE SCREENING ROOM/);
  assert.match(read("components/auth/BootGateView.tsx"), />SANCTUARY</);
  assert.match(read("components/stage/StageHero.tsx"), /ROMANOVA × SANCTUARY/);
  assert.match(read("components/layout/TopBar.tsx"), /class="brand-badge"[^>]*>SANCTUARY</);
  assert.match(read("components/layout/EraConsoleSheet.tsx"), /class="era-en"/);
  assert.match(read("components/concert/ConcertTicketForge.tsx"), /SANCTUARY · \{era\.name\}/);
  assert.match(read("components/library/JournalTicketsTab.tsx"), /發發的放映室 · SANCTUARY/);
});

function createFakeVideo() {
  const listeners = new Map();
  return {
    currentTime: 0,
    duration: Number.NaN,
    paused: true,
    ended: false,
    seeking: false,
    readyState: 0,
    playbackRate: 1,
    volume: 1,
    muted: false,
    playsInline: false,
    preload: "",
    src: "",
    error: null,
    addEventListener(type, fn) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const type = typeof event === "string" ? event : event?.type;
      for (const fn of [...(listeners.get(type) || [])]) {
        fn(event);
      }
      return true;
    },
    canPlayType() {
      return "";
    },
    load() {},
    play() {
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
    },
    removeAttribute(name) {
      if (name === "src") {
        this.src = "";
      }
    },
  };
}

async function flushMicrotasks(turns = 16) {
  for (let i = 0; i < turns; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

test("v3 最近观看：搜索点播不把 channelId 误传为 sourceId，且 iframe 与 video 模式均可写入最近播放", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const savedByUrl = new Map();
  let nextUpdatedAt = 1_700_000_000_000;

  sessionStore.saveSessionToken("test-token");
  libraryStore.resetLibrary();
  playRequestStore.resetPlayRequest();
  playerStore.unmountPlayer();

  const jsonResponse = (payload, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(payload),
  });

  let importPlaylistPayload = null;
  globalThis.fetch = async (url, init = {}) => {
    const method = String(init.method || "GET").toUpperCase();
    const parsedUrl = new URL(String(url), "https://starlight.local");
    const body = init.body ? JSON.parse(String(init.body)) : null;
    requests.push({ method, pathname: parsedUrl.pathname, searchParams: parsedUrl.searchParams, body });

    if (parsedUrl.pathname === "/api/recent-plays" && method === "GET") {
      return jsonResponse({ ok: true, items: [...savedByUrl.values()] });
    }
    if (parsedUrl.pathname === "/api/recent-plays" && method === "PUT") {
      nextUpdatedAt += 1000;
      const item = {
        id: `id:${body.detailUrl}`,
        ...body,
        updatedAt: nextUpdatedAt,
      };
      savedByUrl.set(body.detailUrl, item);
      return jsonResponse({ ok: true, item });
    }
    if (parsedUrl.pathname === "/api/watchlist" && method === "GET") {
      return jsonResponse({ ok: true, items: [] });
    }
    if (parsedUrl.pathname === "/api/import" && method === "GET") {
      return jsonResponse({ ok: true, ...importPlaylistPayload });
    }
    return jsonResponse({ ok: false, message: `unexpected ${method} ${parsedUrl.pathname}` }, 404);
  };

  try {
    // 1. 从搜索结果点播电影天堂剧集：requestPlayFromSearch 必须留空 sourceId，避免撞名 dytt 云播 iframe。
    const req = playRequestStore.requestPlayFromSearch({
      title: "星光影院",
      detailUrl: "/dytt/vod/1001.html",
      channelId: "dytt",
      channelName: "电影天堂",
      cover: "https://img.example/1001.jpg",
    });
    assert.ok(req);
    assert.equal(req.sourceId, "", "搜索结果点播不应把采集站 channelId 误当作播放线路 sourceId");

    // 2. 即使实际落入 iframe 网页播放源（如电影天堂云或仅提供网页播放地址的剧集），开播与切集也应立即写入最近观看。
    importPlaylistPayload = {
      dramaName: "星光影院",
      detailUrl: "/dytt/vod/1001.html",
      cover: "https://img.example/1001.jpg",
      sourceId: "dytt",
      sourceName: "电影天堂云",
      sources: [{ sourceId: "dytt", sourceName: "电影天堂云", count: 2 }],
      episodes: [
        { number: 1, title: "第 1 集", url: "https://cloud.example/embed/1001-1", mediaUrl: "", resolved: true },
        { number: 2, title: "第 2 集", url: "https://cloud.example/embed/1001-2", mediaUrl: "", resolved: true },
      ],
    };

    await playerStore.mountPlayer();
    await flushMicrotasks();

    const importCall = requests.find((entry) => entry.pathname === "/api/import");
    assert.ok(importCall, "挂载播放器后应请求 /api/import");
    assert.equal(importCall.searchParams.get("sourceId"), null, "/api/import 不应携带采集站 channelId 作为 sourceId");
    assert.equal(playerStore.surfaceMode.value, "iframe");

    const iframePuts = requests.filter((entry) => entry.pathname === "/api/recent-plays" && entry.method === "PUT");
    assert.equal(iframePuts.length, 1, "进入 iframe 网页播放源后应立即同步一条最近播放记录");
    assert.equal(iframePuts[0].body.detailUrl, "/dytt/vod/1001.html");
    assert.equal(iframePuts[0].body.sourceId, "dytt");
    assert.equal(iframePuts[0].body.episodeIndex, 0);
    assert.equal(iframePuts[0].body.episodeNumber, 1);
    assert.equal(libraryStore.recentPlays.value.length, 1);
    assert.equal(libraryStore.recentPlays.value[0].dramaName, "星光影院");

    // 切换到第 2 集（仍为 iframe 模式）应更新最近观看集数。
    playerStore.playEpisodeByIndex(1);
    await flushMicrotasks();
    const afterSwitchPuts = requests.filter((entry) => entry.pathname === "/api/recent-plays" && entry.method === "PUT");
    assert.equal(afterSwitchPuts.length, 2, "iframe 模式切集也应更新最近观看记录");
    assert.equal(afterSwitchPuts[1].body.episodeIndex, 1);
    assert.equal(afterSwitchPuts[1].body.episodeNumber, 2);
    assert.equal(libraryStore.recentPlays.value[0].episodeNumber, 2);

    playerStore.unmountPlayer();

    // 3. 直链 <video> 模式：onReady 时即便暂停或时长暂未知（Infinity/NaN）也应写入最近观看；
    //    时长就绪后播过 0.5s 立即补齐 durationSeconds，且流时长为 Infinity 时仍可保存进度。
    requests.length = 0;
    playRequestStore.requestPlayFromSearch({
      title: "直链新剧",
      detailUrl: "/dytt/vod/2002.html",
      channelId: "dytt",
      cover: "https://img.example/2002.jpg",
    });
    importPlaylistPayload = {
      dramaName: "直链新剧",
      detailUrl: "/dytt/vod/2002.html",
      cover: "https://img.example/2002.jpg",
      sourceId: "dyttm3u8",
      sourceName: "电影天堂 M3U8",
      sources: [{ sourceId: "dyttm3u8", sourceName: "电影天堂 M3U8", count: 1 }],
      episodes: [
        { number: 1, title: "第 1 集", url: "https://cdn.example/2002-1.mp4", mediaUrl: "https://cdn.example/2002-1.mp4", resolved: true },
      ],
    };

    await playerStore.mountPlayer();
    const fakeVideo = createFakeVideo();
    playerStore.attachVideoElement(fakeVideo);
    await flushMicrotasks();

    assert.equal(playerStore.surfaceMode.value, "video");

    // 模拟元数据就绪但 duration 为 Infinity（无总时长流）且处于暂停态。
    fakeVideo.readyState = 1;
    fakeVideo.duration = Number.POSITIVE_INFINITY;
    fakeVideo.currentTime = 0;
    fakeVideo.dispatchEvent("loadedmetadata");
    await flushMicrotasks();

    let videoPuts = requests.filter((entry) => entry.pathname === "/api/recent-plays" && entry.method === "PUT");
    assert.equal(videoPuts.length, 1, "video 模式就绪时即便时长未知或未播放满 0.5s 也应先记录最近观看");
    assert.equal(videoPuts[0].body.detailUrl, "/dytt/vod/2002.html");
    assert.equal(videoPuts[0].body.progressSeconds, 0);
    assert.equal(videoPuts[0].body.durationSeconds, 0);
    assert.equal(libraryStore.recentPlays.value[0].detailUrl, "/dytt/vod/2002.html");

    // 随后时长就绪并播放过 0.5s，应立即补齐 durationSeconds。
    fakeVideo.duration = 2700;
    fakeVideo.currentTime = 1.2;
    fakeVideo.dispatchEvent("timeupdate");
    await flushMicrotasks();

    videoPuts = requests.filter((entry) => entry.pathname === "/api/recent-plays" && entry.method === "PUT");
    assert.equal(videoPuts.length, 2, "时长就绪后播过 0.5s 应立即同步真实进度与总时长");
    assert.equal(videoPuts[1].body.progressSeconds, 1);
    assert.equal(videoPuts[1].body.durationSeconds, 2700);

    // 4. 续播已有断点时，若在 applyStartTime 尚未生效前触发 onReady / pause（currentTime 仍为 0），不得把旧进度冲成 0。
    playerStore.detachVideoElement(fakeVideo);
    playerStore.unmountPlayer();
    requests.length = 0;
    const savedResumeItem = {
      id: "id:/dytt/vod/3003.html",
      detailUrl: "/dytt/vod/3003.html",
      dramaName: "断点续播剧",
      sourceId: "dyttm3u8",
      episodeIndex: 0,
      episodeNumber: 1,
      episodeTitle: "第 1 集",
      cover: "https://img.example/3003.jpg",
      progressSeconds: 600,
      durationSeconds: 2400,
      updatedAt: nextUpdatedAt + 1000,
    };
    savedByUrl.set(savedResumeItem.detailUrl, savedResumeItem);
    importPlaylistPayload = {
      dramaName: "断点续播剧",
      detailUrl: "/dytt/vod/3003.html",
      cover: "https://img.example/3003.jpg",
      sourceId: "dyttm3u8",
      sourceName: "电影天堂 M3U8",
      sources: [{ sourceId: "dyttm3u8", sourceName: "电影天堂 M3U8", count: 1 }],
      episodes: [
        { number: 1, title: "第 1 集", url: "https://cdn.example/3003-1.mp4", mediaUrl: "https://cdn.example/3003-1.mp4", resolved: true },
      ],
    };
    playRequestStore.requestPlayFromRecent(savedResumeItem);
    const mountPromise = playerStore.mountPlayer();
    await flushMicrotasks();
    assert.ok(playerStore.resumePrompt.value, "存在有效断点时应展示续播提示");
    playerStore.resolveResumePrompt(600);
    await mountPromise;

    const resumeVideo = createFakeVideo();
    // 模拟 applyStartTime 尚未成功 seek（currentTime 写入失败仍为 0）。
    Object.defineProperty(resumeVideo, "currentTime", {
      get() { return 0; },
      set() { throw new Error("seek not ready"); },
      configurable: true,
    });
    playerStore.attachVideoElement(resumeVideo);
    await flushMicrotasks();
    resumeVideo.readyState = 1;
    resumeVideo.duration = Number.NaN;
    resumeVideo.dispatchEvent("loadedmetadata");
    resumeVideo.dispatchEvent("pause");
    await flushMicrotasks();

    const resumePuts = requests.filter((entry) => entry.pathname === "/api/recent-plays" && entry.method === "PUT");
    assert.equal(resumePuts.length, 1, "断点尚未 seek 到位前不应把 0 秒覆盖写入");
    assert.equal(resumePuts[0].body.progressSeconds, 600);
    assert.equal(resumePuts[0].body.durationSeconds, 2400);
    playerStore.detachVideoElement(resumeVideo);
    playerStore.unmountPlayer();
  } finally {
    playerStore.unmountPlayer();
    libraryStore.resetLibrary();
    playRequestStore.resetPlayRequest();
    sessionStore.clearSessionToken();
    globalThis.fetch = originalFetch;
  }
});

test("v3 核心形象焕活与盲盒抽卡机 + 3D 镭射小卡册集成", () => {
  resetJournal();
  assert.equal(fanContent.GACHA_CARDS.length, 24, "盲盒图鉴应包含 24 张小卡");
  for (const card of fanContent.GACHA_CARDS) {
    assert.ok(card.seriesCode && card.subtitle && card.quote, `${card.id} 应具备完整小卡元数据`);
    assert.ok(["sulong", "pangbao", "duo"].includes(card.idolTag), `${card.id} idolTag 非法`);
    assert.doesNotMatch(card.quote, /^(?:素龙|胖宝|双宝|隐藏款密语)[：:]/, `${card.id} 寄语不应带发言人前缀`);
  }

  concertStore.setConcertTab("gacha");
  assert.equal(concertStore.concertTab.value, "gacha");
  concertStore.setConcertTab("live");
  assert.equal(concertStore.concertTab.value, "live");

  const first = concertStore.drawBlindBox();
  assert.ok(first.card);
  assert.equal(first.isNew, true, "首抽应收录新小卡");
  assert.equal(first.count, 1);
  assert.equal(concertStore.gachaCollectedCount.value, 1);
  assert.equal(concertStore.gachaTotalOwnedCount.value, 1);
  assert.equal(concertStore.getGachaCardCount(first.card.id), 1);

  // 验证可重复获得同一张小卡并累计持有数量，同时备份导入导出保留计数。
  assert.equal(journalStore.recordGachaCard(first.card.id), false);
  assert.equal(concertStore.getGachaCardCount(first.card.id), 2, "重复获得应累计持有数量");
  assert.equal(concertStore.gachaCollectedCount.value, 1, "图鉴去重数不变");
  assert.equal(concertStore.gachaTotalOwnedCount.value, 2, "总持有张数应递增");

  const exported = journalStore.buildJournalExport();
  resetJournal();
  assert.equal(concertStore.gachaTotalOwnedCount.value, 0);
  const imported = journalStore.importJournalJson(exported);
  assert.equal(imported.ok, true);
  assert.equal(concertStore.getGachaCardCount(first.card.id), 2, "导入备份应恢复重复持有数量");

  const read = (relative) => fs.readFileSync(path.join(CLIENT_ROOT, relative), "utf8");
  const heroSource = read("components/stage/StageHero.tsx");
  assert.match(heroSource, /standee-acrylic-slab/, "首页双宝应升级为亚克力立牌");
  assert.match(heroSource, /standee-scene-btn/, "应支持切换陈列微场景");
  assert.match(heroSource, /openChatSheet/, "长按立牌应支持直呼 AI 双宝聊天");
  assert.doesNotMatch(heroSource, /standee-bubble-tag/, "首页立牌气泡不应显示发言人前缀标签");

  const concertView = read("components/concert/ConcertHallView.tsx");
  assert.match(concertView, /<BlindBoxGachaMachine\b/);
  assert.match(concertView, /<PhotocardBinder\b/);
});

test("v3 自实现播放器全屏兜底与移动端控制层防闪退", async () => {
  const read = (relative) => fs.readFileSync(path.join(CLIENT_ROOT, relative), "utf8");

  // 1. 控制层必须仅响应 mouse 指针移入/移出，避免移动端兼容 mousemove 造成控制层闪现即隐藏。
  const overlaySource = read("components/player/TheaterControlsOverlay.tsx");
  assert.doesNotMatch(overlaySource, /\bonMouseMove=/, "不得直接绑定无 pointerType 区分的 onMouseMove");
  assert.doesNotMatch(overlaySource, /\bonMouseLeave=/, "不得直接绑定无 pointerType 区分的 onMouseLeave");
  assert.match(overlaySource, /onPointerMove=\{handleControlsPointerMove\}/);
  assert.match(overlaySource, /onPointerLeave=\{handleControlsPointerLeave\}/);
  assert.match(overlaySource, /if\s*\(event\.pointerType\s*!==\s*"mouse"\)/);
  assert.match(overlaySource, /const targetVisible = !visibleRef\.current/);

  // 2. 全屏 CSS 必须解除 16/9 与 max-height 约束，并支持网页全屏兜底。
  const playerCss = read("styles/player.css");
  assert.match(playerCss, /\.theater-surface:fullscreen[\s\S]*max-height:\s*none[\s\S]*aspect-ratio:\s*auto/);
  assert.match(playerCss, /\.player-stage\.is-pseudo-fullscreen\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0/);
  assert.match(playerCss, /\.theater-ui:not\(\.is-visible\)\s+\.theater-ui-bottom/);

  // 3. 运行时全屏降级：当原生 requestFullscreen 被拒或不可用时，应自动进入网页全屏并可再次切换退出。
  playerStore.exitPlayerFullscreen();
  assert.equal(playerStore.isFullscreen.value, false);
  assert.equal(playerStore.isPseudoFullscreen.value, false);

  const rejectingContainer = {
    requestFullscreen: () => Promise.reject(new Error("blocked")),
  };
  playerStore.requestPlayerFullscreen(rejectingContainer);
  await flushMicrotasks();
  assert.equal(playerStore.isPseudoFullscreen.value, true, "原生全屏被拒时应自动降级为网页全屏");
  assert.equal(playerStore.isFullscreen.value, true);

  playerStore.requestPlayerFullscreen(rejectingContainer);
  assert.equal(playerStore.isPseudoFullscreen.value, false, "再次点击全屏应退出网页全屏");
  assert.equal(playerStore.isFullscreen.value, false);

  // 4. 原生全屏静默 no-op（resolve 但未进入 fullscreenElement）也应自动降级网页全屏。
  const prevFullscreenElement = document.fullscreenElement;
  try {
    document.fullscreenElement = null;
    const silentNoopContainer = {
      requestFullscreen: () => Promise.resolve(),
    };
    playerStore.requestPlayerFullscreen(silentNoopContainer);
    await new Promise((resolve) => setTimeout(resolve, 140));
    assert.equal(playerStore.isPseudoFullscreen.value, true, "静默无响应的 requestFullscreen 应自动降级网页全屏");
    playerStore.exitPlayerFullscreen();

    // 5. 原生全屏真正生效时（fullscreenElement 指向容器），不应误入网页全屏。
    let nativeRequested = 0;
    const nativeContainer = {
      requestFullscreen: () => {
        nativeRequested += 1;
        document.fullscreenElement = nativeContainer;
        return Promise.resolve();
      },
    };
    playerStore.requestPlayerFullscreen(nativeContainer);
    await flushMicrotasks();
    assert.equal(nativeRequested, 1);
    assert.equal(playerStore.isFullscreen.value, true);
    assert.equal(playerStore.isPseudoFullscreen.value, false);
  } finally {
    document.fullscreenElement = prevFullscreenElement;
    playerStore.exitPlayerFullscreen();
  }
});
