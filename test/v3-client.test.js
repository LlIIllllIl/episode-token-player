"use strict";

// v3 前端架构测试：Era 切换、Auth 401/429、动态流筛选与收藏、
// 企划馆 / Vault 12 星章、纯 DOM Markdown XSS 与语音分句。
// 通过 Vite SSR 直接加载真实 TypeScript store，避免旧测试的 VM 桩漂移。

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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
