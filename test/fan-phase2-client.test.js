"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const vm = require("node:vm");
const { signal, computed, effect, batch } = require("@preact/signals");

const ROOT = path.resolve(__dirname, "..");

async function loadClient(file, names, bindings = {}) {
  const { transformWithOxc } = await import("vite");
  const source = await fs.readFile(path.join(ROOT, "src/client", file), "utf8");
  const { code } = await transformWithOxc(source, file, { jsx: { runtime: "automatic", importSource: "preact" } });
  const executable = code.replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/\bexport (?=(?:async )?(?:function|const|class))/g, "");
  const context = vm.createContext({
    signal, effect, computed, batch, console, URL, URLSearchParams, AbortController,
    setTimeout, clearTimeout, atob, Blob,
    ...bindings,
  });
  vm.runInContext(`${executable}\nglobalThis.result = { ${names.join(", ")} };`, context, { filename: file });
  return context.result;
}

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

function componentHooks() {
  const refs = [], effects = [], states = [];
  let refIndex = 0, stateIndex = 0;
  const jsx = (type, props) => ({ type, props });
  return {
    refs, effects, states,
    reset() { refIndex = 0; stateIndex = 0; effects.length = 0; },
    bindings: {
      _jsx: jsx, _jsxs: jsx, _Fragment: "fragment", useId: () => "test-id",
      useRef: (initial) => refs[refIndex++] ||= { current: initial },
      useEffect: (fn) => { effects.push(fn); },
      useLayoutEffect: (fn) => { effects.push(fn); },
      useState: (initial) => {
        const index = stateIndex++;
        if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
        return [states[index], (next) => { states[index] = typeof next === "function" ? next(states[index]) : next; }];
      },
    },
  };
}

function nodes(tree, predicate) {
  if (!tree || typeof tree !== "object") return [];
  return [...(predicate(tree) ? [tree] : []), ...[tree.props?.children].flat(Infinity).flatMap((child) => nodes(child, predicate))];
}
const node = (tree, predicate) => nodes(tree, predicate)[0];
const text = (tree) => typeof tree === "string" || typeof tree === "number" ? String(tree)
  : tree && typeof tree === "object" ? [tree.props?.children].flat(Infinity).map(text).join("") : "";
const flush = async () => { for (let index = 0; index < 8; index += 1) await Promise.resolve(); };

const EMPTY_STATS = {
  feedSulong: 0, feedPangbao: 0, wrongFeedSulong: false, wrongFeedPangbao: false,
  theaterSeenIds: [], eggsFound: [],
};

async function loadJournal(bindings = {}) {
  const toasts = [];
  const prompts = [];
  const store = await loadClient("stores/fanJournal.ts", [
    "fanTickets", "fanBookmarks", "fanBadgesSeen", "ticketPreview", "fanTicketCount", "fanBookmarkCount",
    "issueTicket", "tagEpisodeMood", "addBookmark", "bookmarksForEpisode", "removeBookmark",
    "updateTicketNote", "formatBookmarkClock", "slotLabelFor", "openTicketPreview", "closeTicketPreview",
    "FAN_BADGES", "unlockedBadgeIds", "checkBadgeUnlocks", "buildJournalExport", "importJournalJson",
    "clearJournal", "TICKETS_KEY", "BOOKMARKS_KEY", "BADGES_KEY", "MAX_TICKETS", "MAX_BOOKMARKS",
    "TICKET_NOTE_MAX", "FAN_MOOD_META", "FAN_MOOD_ORDER",
  ], {
    localStorage: memoryStorage(),
    fanStats: signal({ ...EMPTY_STATS }),
    localDateKey: (date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`,
    showToast: (message, tone, options) => toasts.push({ message, tone, options }),
    confirmAction: async (options) => { prompts.push(options); return bindings.confirm === undefined ? true : bindings.confirm; },
    ...bindings,
  });
  return { ...store, toasts, prompts };
}

test("观影手账票根同日同集去重、心情累加、短评限 24 字并安全容错", async () => {
  const journal = await loadJournal();
  const first = journal.issueTicket({ dramaName: "  剧名  ", episodeTitle: "第 1 集", watchedAt: new Date(2026, 8, 17, 22, 30).getTime() });
  assert.ok(first);
  assert.equal(first.dramaName, "剧名");
  assert.equal(first.slotLabel.startsWith("深夜档"), true);
  assert.match(first.serialNo, /^NO\.0917-0327-\d{3}$/);
  const second = journal.issueTicket({
    dramaName: "剧名", episodeTitle: "第 1 集", watchedAt: new Date(2026, 8, 17, 23, 0).getTime(), mood: "volt",
  });
  assert.equal(second.id, first.id, "同剧同集同日回到同一张票根");
  assert.equal(journal.fanTickets.value.length, 1);
  assert.equal(second.moods.volt, 1);
  const third = journal.issueTicket({
    dramaName: "剧名", episodeTitle: "第 1 集", watchedAt: new Date(2026, 8, 17, 23, 30).getTime(), mood: "coffee",
  });
  assert.equal(third.moods.volt, 1);
  assert.equal(third.moods.coffee, 1);
  journal.updateTicketNote(first.id, "字".repeat(30));
  assert.equal(journal.fanTickets.value[0].note.length, journal.TICKET_NOTE_MAX);
  assert.equal(journal.issueTicket({ dramaName: "", episodeTitle: "第 1 集" }), null);
  assert.equal(journal.formatBookmarkClock(125.8), "02:05");
  assert.equal(journal.formatBookmarkClock(-3), "00:00");
  assert.equal(journal.slotLabelFor(new Date(2026, 0, 1, 3, 5).getTime()).startsWith("深夜档"), true);
  assert.equal(journal.slotLabelFor(new Date(2026, 0, 1, 8, 5).getTime()).startsWith("上午档"), true);
  assert.equal(journal.slotLabelFor(new Date(2026, 0, 1, 13, 5).getTime()).startsWith("午后档"), true);
  assert.equal(journal.slotLabelFor(new Date(2026, 0, 1, 18, 5).getTime()).startsWith("晚间档"), true);
});

test("高能书签按剧集与秒数去重、300 条上限、按时间排序并可删除", async () => {
  const journal = await loadJournal();
  const base = { detailUrl: "/api/vod/1.html", dramaName: "剧名", episodeIndex: 2 };
  const one = journal.addBookmark({ ...base, timeSeconds: 12.9, mood: "volt" });
  const two = journal.addBookmark({ ...base, timeSeconds: 12.2, mood: "leaf" });
  assert.equal(one.id, two.id, "同秒重复点按只更新同一条");
  assert.equal(journal.fanBookmarks.value.length, 1);
  assert.equal(journal.fanBookmarks.value[0].mood, "leaf");
  assert.equal(journal.addBookmark({ ...base, timeSeconds: NaN, mood: "volt" }), null);
  assert.equal(journal.addBookmark({ ...base, timeSeconds: 4, mood: "unknown" }), null);
  assert.equal(journal.addBookmark({ ...base, episodeIndex: -1, timeSeconds: 4, mood: "volt" }), null);
  for (let index = 0; index < 305; index += 1) {
    journal.addBookmark({ ...base, timeSeconds: 100 + index, mood: "coffee" });
  }
  assert.equal(journal.fanBookmarks.value.length, journal.MAX_BOOKMARKS);
  const forEpisode = journal.bookmarksForEpisode(base.detailUrl, 2);
  assert.equal(forEpisode.length, journal.MAX_BOOKMARKS);
  assert.ok(forEpisode[0].timeSeconds <= forEpisode.at(-1).timeSeconds);
  journal.removeBookmark(forEpisode[0].id);
  assert.equal(journal.bookmarksForEpisode(base.detailUrl, 2).length, journal.MAX_BOOKMARKS - 1);
  assert.equal(journal.bookmarksForEpisode("/api/vod/2.html", 2).length, 0);
});

test("票根与书签坏数据清洗、存储拒绝时保持内存态、导出导入与清空", async () => {
  const dirty = JSON.stringify([
    null, 3, { dramaName: "", episodeTitle: "集" },
    {
      id: "t1", dramaName: " 剧 ", episodeTitle: " 集 ", watchedAt: 123,
      serialNo: "bad", companion: "hacker", moods: { volt: 3, coffee: -1, leaf: "x" }, note: "x".repeat(80),
    },
  ]);
  const storage = memoryStorage({
    "etp:fan-tickets:v1": dirty,
    "etp:fan-bookmarks:v1": JSON.stringify([
      { detailUrl: "u", episodeIndex: 0, timeSeconds: 3.2, mood: "volt", label: "" },
      { detailUrl: "u", episodeIndex: -1, timeSeconds: 3, mood: "volt" },
      { detailUrl: "u", episodeIndex: 0, timeSeconds: 3, mood: "bad" },
      "bad",
    ]),
    "etp:fan-badges:v1": JSON.stringify(["a", "a", 3, "b"]),
  });
  const journal = await loadJournal({ localStorage: storage });
  assert.equal(journal.fanTickets.value.length, 1);
  assert.equal(journal.fanTickets.value[0].dramaName, "剧");
  assert.match(journal.fanTickets.value[0].serialNo, /^NO\.0917-0327-\d{3}$/);
  assert.equal(journal.fanTickets.value[0].companion, "dual");
  assert.deepEqual(Array.from(Object.keys(journal.fanTickets.value[0].moods)), ["volt"]);
  assert.equal(journal.fanTickets.value[0].note.length, journal.TICKET_NOTE_MAX);
  assert.equal(journal.fanBookmarks.value.length, 1);
  assert.equal(journal.fanBookmarks.value[0].label, "十万伏特名场面");
  assert.deepEqual(Array.from(journal.fanBadgesSeen.value), ["a", "b"]);

  const denied = await loadJournal({
    localStorage: { getItem() { throw Error("denied"); }, setItem() { throw Error("quota"); }, removeItem() { throw Error("denied"); } },
  });
  assert.equal(denied.fanTickets.value.length, 0);
  assert.doesNotThrow(() => denied.issueTicket({ dramaName: "剧", episodeTitle: "集" }));
  assert.doesNotThrow(() => denied.addBookmark({ episodeIndex: 0, timeSeconds: 1, mood: "volt" }));

  const exported = JSON.parse(journal.buildJournalExport(new Date("2026-09-17T00:00:00.000Z")));
  assert.equal(exported.version, 1);
  assert.equal(exported.tickets.length, 1);
  assert.equal(exported.bookmarks.length, 1);
  assert.equal("images" in exported.tickets[0], false, "导出不包含图片 Base64");

  const bad = journal.importJournalJson("{bad");
  assert.equal(bad.ok, false);
  assert.match(bad.message, /读不出来/);
  assert.equal(journal.importJournalJson("[]").ok, false);
  assert.equal(journal.importJournalJson("{}").ok, false);

  const restored = journal.importJournalJson(JSON.stringify({
    tickets: [{ dramaName: "新剧", episodeTitle: "第 2 集", watchedAt: 1 }],
    bookmarks: [{ detailUrl: "u", episodeIndex: 1, timeSeconds: 9, mood: "tissue" }],
    badges: ["star-code"],
  }));
  assert.equal(restored.ok, true);
  assert.equal(restored.tickets, 1);
  assert.equal(restored.bookmarks, 1);
  assert.equal(journal.fanTickets.value[0].dramaName, "新剧");
  assert.equal(journal.fanBookmarks.value[0].mood, "tissue");
  assert.equal(JSON.parse(storage.getItem("etp:fan-tickets:v1")).length, 1);

  assert.equal(await journal.clearJournal(), true);
  assert.equal(journal.fanTickets.value.length, 0);
  assert.equal(journal.fanBookmarks.value.length, 0);
  assert.equal(journal.fanBadgesSeen.value.length, 0);
  assert.equal(journal.prompts[0].danger, true);
});

test("首张票根点亮圣所初遇徽章且只提醒一次", async () => {
  const journal = await loadJournal();
  journal.issueTicket({ dramaName: "剧", episodeTitle: "第 1 集" });
  assert.ok(journal.fanBadgesSeen.value.includes("sanctuary-first"));
  const badgeToasts = journal.toasts.filter((entry) => entry.message.includes("圣所初遇"));
  assert.equal(badgeToasts.length, 1);
  journal.issueTicket({ dramaName: "剧", episodeTitle: "第 2 集" });
  assert.equal(journal.toasts.filter((entry) => entry.message.includes("圣所初遇")).length, 1);
  assert.ok(journal.FAN_BADGES.length >= 8);
});

test("双宝流式文本宽松解析前缀、合并气泡兜底且不吞字", async () => {
  const dual = await loadClient("features/dualChat.ts", [
    "parseDualSegments", "stripDualPrefixes", "segmentsToSpeechText", "DUAL_SPEAKER_NAMES",
  ]);
  const standard = dual.parseDualSegments("[素龙]: 这段好燃\n[胖宝]: 我给你递水");
  assert.deepEqual(Array.from(standard, (segment) => segment.speaker), ["sulong", "pangbao"]);
  assert.deepEqual(Array.from(standard, (segment) => segment.text), ["这段好燃", "我给你递水"]);
  const wide = dual.parseDualSegments("【胖宝】：先别急\n素龙：我在");
  assert.deepEqual(Array.from(wide, (segment) => segment.speaker), ["pangbao", "sulong"]);
  const opening = dual.parseDualSegments("一起看吧\n[素龙]: 好\n[胖宝]: 嗯");
  assert.deepEqual(Array.from(opening, (segment) => segment.speaker), ["combined", "sulong", "pangbao"]);
  assert.equal(opening[0].text, "一起看吧");
  const multiline = dual.parseDualSegments("[素龙]: 第一行\n第二行\n[胖宝]: 第三行");
  assert.equal(multiline[0].text, "第一行\n第二行");
  const fallback = dual.parseDualSegments("没有任何前缀的一整段回复");
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].speaker, "combined");
  assert.equal(fallback[0].text, "没有任何前缀的一整段回复");
  assert.equal(dual.parseDualSegments("   ").length, 0);
  assert.equal(dual.stripDualPrefixes("[素龙]: 你好\n素龙：再见"), "你好\n再见");
  assert.equal(dual.segmentsToSpeechText([{ text: "甲" }, { text: "乙" }]), "甲，乙");
  assert.equal(dual.DUAL_SPEAKER_NAMES.combined, "双宝");
});

test("票根保存三层降级：系统分享、取消静默、移动端预览、桌面下载与失败", async () => {
  const result = { dataUrl: "data:image/png;base64,AAAA", blob: { type: "image/png" }, fileName: "ticket.png" };
  const makeEnv = async (navigator, extra = {}) => {
    const previews = [];
    const module = await loadClient("features/ticketSave.ts", ["saveTicketImage"], {
      navigator,
      File: class File {
        constructor(parts, name, options) { this.name = name; this.type = options?.type || ""; }
      },
      setTimeout: (fn) => { fn(); return 1; },
      openTicketPreview: (dataUrl, fileName) => previews.push({ dataUrl, fileName }),
      ...extra,
    });
    return { ...module, previews };
  };

  const shared = await makeEnv({
    canShare: () => true,
    share: async () => {},
    maxTouchPoints: 0,
  });
  assert.equal(await shared.saveTicketImage(result), "shared");
  assert.equal(shared.previews.length, 0);

  const cancelled = await makeEnv({
    canShare: () => true,
    share: async () => { const error = new Error("cancel"); error.name = "AbortError"; throw error; },
  });
  assert.equal(await cancelled.saveTicketImage(result), "cancelled");
  assert.equal(cancelled.previews.length, 0, "用户取消分享不弹预览也不报错");

  const mobile = await makeEnv({
    canShare: () => false,
    share: async () => {},
  }, { window: { matchMedia: () => ({ matches: true }) } });
  assert.equal(await mobile.saveTicketImage(result), "preview");
  assert.equal(mobile.previews.length, 1);
  assert.equal(mobile.previews[0].fileName, "ticket.png");

  const clicked = [];
  const desktop = await makeEnv({
    canShare: () => false,
    share: async () => {},
    maxTouchPoints: 0,
  }, {
    window: { matchMedia: () => ({ matches: false }) },
    document: {
      createElement: () => ({ click() { clicked.push("click"); }, remove() {}, href: "", download: "" }),
      body: { appendChild() {} },
    },
    URL: { createObjectURL: () => "blob:ticket", revokeObjectURL() {} },
  });
  assert.equal(await desktop.saveTicketImage(result), "download");
  assert.deepEqual(clicked, ["click"]);

  const failed = await makeEnv({
    canShare: () => false,
  }, {
    window: { matchMedia: () => ({ matches: false }) },
    document: undefined,
  });
  assert.equal(await failed.saveTicketImage(result), "failed");
});

test("手账入口显式指定 Tab 时不会被异步继续观看记录抢切", async () => {
  const recentPlays = signal([]);
  const watchlist = signal([]);
  const store = await loadClient("stores/library.ts", [
    "activeLibraryTab", "librarySheetOpen", "libraryTotalCount", "openLibrarySheet", "setLibraryTab",
    "recentPlays", "watchlist", "closeLibrarySheet",
  ], {
    token: signal("test"), authSessionSerial: signal(1),
    apiRequest: async () => ({ items: [] }),
    normalizeRecentPlays: (items) => items || [],
    normalizeWatchlistItems: (items) => items || [],
    mergeRecentPlay: (previous, item) => [item, ...previous],
    mergeWatchlistItem: (previous, item) => [item, ...previous],
    canonicalWatchlistUrl: (value) => value,
    findWatchlistItem: () => null,
    createSerialTaskQueue: () => ({ enqueue: async (task) => task() }),
    confirmAction: async () => true,
    showToast() {},
  });
  store.openLibrarySheet("journal");
  assert.equal(store.activeLibraryTab.value, "journal");
  assert.equal(store.librarySheetOpen.value, true);
  await flush();
  assert.equal(store.activeLibraryTab.value, "journal", "异步回包后仍停留在观影手账");
  store.recentPlays.value = [{ id: "r1" }];
  store.watchlist.value = [{ id: "w1" }];
  assert.equal(store.libraryTotalCount.value, 2, "手账票根不计入角标总数");
  store.closeLibrarySheet();
  assert.equal(store.librarySheetOpen.value, false);
});

test("片单抽屉第三 Tab 观影手账、方向键三向循环与票根角标", async () => {
  const hooks = componentHooks();
  const activeLibraryTab = signal("recent");
  const store = {
    activeLibraryTab,
    librarySheetOpen: signal(true),
    recentPlays: signal([]),
    watchlist: signal([]),
    recentBusyId: signal(""), recentError: signal(false), recentLoading: signal(false),
    recentMessage: signal({ text: "", tone: "" }),
    watchlistBusyId: signal(""), watchlistError: signal(false), watchlistLoading: signal(false),
    watchlistMessage: signal({ text: "", tone: "" }),
    fanTicketCount: signal(3),
    setLibraryTab: (tab) => { activeLibraryTab.value = tab; },
    closeLibrarySheet() {}, loadRecentPlays() {}, loadWatchlist() {}, clearRecentPlays() {},
    clearWatchlist() {}, removeRecentPlay() {}, removeWatchlistItem() {},
    selectRecentPlay() {}, selectWatchlistItem() {},
    safeActionUrl: (value) => value,
    BottomSheet: "sheet", CollectionSkeletonList: "skeleton", FanJournalTab: "fan-journal",
  };
  const { LibrarySheet } = await loadClient("components/library/LibrarySheet.tsx", ["LibrarySheet"], {
    ...hooks.bindings, ...store,
  });
  let tree = LibrarySheet();
  const tabs = nodes(tree, (entry) => entry.props?.role === "tab");
  assert.equal(tabs.length, 3);
  assert.match(text(tabs[2]), /观影手账/);
  assert.match(text(tabs[2]), /3/);
  assert.equal(activeLibraryTab.value, "recent");
  assert.equal(node(tree, (entry) => entry.type === "fan-journal"), undefined);

  let prevented = 0;
  tabs[0].props.onKeyDown({ key: "ArrowRight", preventDefault() { prevented += 1; } });
  assert.equal(prevented, 1);
  assert.equal(activeLibraryTab.value, "watchlist");
  hooks.reset(); tree = LibrarySheet();
  assert.equal(node(tree, (entry) => entry.type === "fan-journal"), undefined);
  nodes(tree, (entry) => entry.props?.role === "tab")[1]
    .props.onKeyDown({ key: "ArrowRight", preventDefault() {} });
  assert.equal(activeLibraryTab.value, "journal");
  hooks.reset(); tree = LibrarySheet();
  assert.ok(node(tree, (entry) => entry.type === "fan-journal"));
  nodes(tree, (entry) => entry.props?.role === "tab")[2]
    .props.onKeyDown({ key: "ArrowRight", preventDefault() {} });
  assert.equal(activeLibraryTab.value, "recent", "方向键从手账回到继续观看");
  hooks.reset(); tree = LibrarySheet();
  nodes(tree, (entry) => entry.props?.role === "tab")[0]
    .props.onKeyDown({ key: "ArrowLeft", preventDefault() {} });
  assert.equal(activeLibraryTab.value, "journal", "左方向键从继续观看循环到手账");
});

test("陪看席值班切换、打 Call、书签跳转删除、票根与带剧聊天完整交互", async () => {
  const hooks = componentHooks();
  const calls = [];
  const companionDuty = signal("dual");
  const companionWhispers = signal([{ id: "w1", text: "这段好燃", at: 1 }]);
  const surfaceMode = signal("video");
  const bookmarks = [
    { id: "b1", detailUrl: "u", dramaName: "剧", episodeIndex: 0, timeSeconds: 42, mood: "volt", label: "名场面", createdAt: 1 },
  ];
  const bindings = {
    ...hooks.bindings,
    token: signal("test"), aiChatEnabled: signal(true),
    openChat: (persona, canOpen, context, mode) => calls.push(["chat", persona, canOpen, context, mode]),
    closeCompanionSheet: () => calls.push(["close-sheet"]),
    companionDuty, companionWhispers,
    currentEpisodeKey: () => "u::0",
    getCurrentEpisodeMoods: () => ({ volt: 2, coffee: 1 }),
    getEpisodeMoodCount: (mood) => mood === "volt" ? 2 : 0,
    pushCompanionWhisper: (text) => calls.push(["whisper", text]),
    resetCompanionWhispers: () => calls.push(["reset-whispers"]),
    setCompanionDuty: (duty) => { calls.push(["duty", duty]); companionDuty.value = duty; },
    triggerCompanionCall: (mood) => calls.push(["call", mood]),
    bookmarksForEpisode: () => bookmarks,
    FAN_MOOD_META: {
      volt: { emoji: "⚡", label: "十万伏特", bookmarkLabel: "名场面" },
      coffee: { emoji: "☕", label: "续杯咖啡", bookmarkLabel: "名场面" },
      leaf: { emoji: "🍃", label: "喂片叶子", bookmarkLabel: "名场面" },
      tissue: { emoji: "🌙", label: "递纸巾", bookmarkLabel: "名场面" },
    },
    FAN_MOOD_ORDER: ["volt", "coffee", "leaf", "tissue"],
    formatBookmarkClock: (seconds) => `00:${String(seconds).padStart(2, "0")}`,
    issueTicket: (options) => calls.push(["ticket", options]),
    removeBookmark: (id) => calls.push(["remove", id]),
    currentIndex: signal(0), dramaName: signal("剧名"),
    episodes: signal([{ title: "第 1 集" }]),
    getCurrentPlaybackTime: () => 65.2,
    playbackPhase: signal("playing"),
    seekToSeconds: (seconds) => { calls.push(["seek", seconds]); return true; },
    sourceDetail: signal({ detailUrl: "u" }), surfaceMode,
  };
  const { CompanionPanel } = await loadClient("components/player/CompanionPanel.tsx", ["CompanionPanel"], bindings);
  let tree = CompanionPanel({ variant: "sheet" });
  assert.equal(nodes(tree, (entry) => entry.props?.class === "companion-call").length, 4);
  assert.match(text(tree), /本集 ×2/);
  assert.match(text(tree), /00:42/);
  node(tree, (entry) => entry.props?.["data-mood"] === "leaf").props.onClick();
  assert.deepEqual(calls.find((entry) => entry[0] === "call"), ["call", "leaf"]);
  node(tree, (entry) => entry.props?.class === "companion-bookmark-jump").props.onClick();
  assert.deepEqual(calls.find((entry) => entry[0] === "seek"), ["seek", 42]);
  node(tree, (entry) => entry.props?.class === "companion-bookmark-remove").props.onClick();
  assert.deepEqual(calls.find((entry) => entry[0] === "remove"), ["remove", "b1"]);
  node(tree, (entry) => text(entry) === "🎫 打孔存票根").props.onClick();
  const ticketCall = calls.find((entry) => entry[0] === "ticket");
  assert.equal(ticketCall[1].dramaName, "剧名");
  assert.equal(ticketCall[1].episodeTitle, "第 1 集");
  assert.equal(ticketCall[1].companion, "dual");
  assert.deepEqual(ticketCall[1].moodCounts, { volt: 2, coffee: 1 }, "手动打孔合并本集心情计数");
  node(tree, (entry) => text(entry) === "💬 带着这集找 TA 聊").props.onClick();
  assert.deepEqual(calls.find((entry) => entry[0] === "close-sheet"), ["close-sheet"]);
  let chatCall = calls.filter((entry) => entry[0] === "chat").at(-1);
  assert.equal(chatCall[1], "sulong");
  assert.equal(chatCall[2], true);
  assert.equal(chatCall[3].dramaName, "剧名");
  assert.equal(chatCall[3].episodeTitle, "第 1 集");
  assert.equal(chatCall[3].progressText, "看到 01:05");
  assert.equal(chatCall[4], "dual_theater", "双宝值班直接进入同屏模式");

  node(tree, (entry) => entry.props?.class === "companion-duty-option").props.onClick();
  assert.deepEqual(calls.find((entry) => entry[0] === "duty"), ["duty", "sulong"]);
  hooks.reset();
  tree = CompanionPanel({ variant: "sheet" });
  node(tree, (entry) => text(entry) === "💬 带着这集找 TA 聊").props.onClick();
  chatCall = calls.filter((entry) => entry[0] === "chat").at(-1);
  assert.equal(chatCall[1], "sulong");
  assert.equal(chatCall[4], "single");

  companionDuty.value = "pangbao";
  hooks.reset();
  tree = CompanionPanel({ variant: "sheet" });
  node(tree, (entry) => text(entry) === "💬 带着这集找 TA 聊").props.onClick();
  chatCall = calls.filter((entry) => entry[0] === "chat").at(-1);
  assert.equal(chatCall[1], "pangbao", "胖宝值班打开胖宝单聊");
  assert.equal(chatCall[4], "single");

  hooks.reset();
  surfaceMode.value = "iframe";
  tree = CompanionPanel({ variant: "desktop" });
  assert.match(text(tree), /心情贴纸/);
  assert.equal(node(tree, (entry) => entry.props?.class === "companion-bookmark-jump"), undefined);
  assert.match(text(tree), /素龙 & 胖宝/);
});

test("打 Call 视频与 iframe 都写入本集心情计数，视频额外留书签", async () => {
  const marked = [];
  const bookmarks = [];
  const sourceDetail = signal({ detailUrl: "/d/1", dramaName: "" });
  const surfaceMode = signal("video");
  const store = await loadClient("stores/companion.ts", [
    "triggerCompanionCall", "getCurrentEpisodeMoods", "episodeCallCounts", "companionDuty",
  ], {
    setTimeout: () => 1, clearTimeout() {},
    dutyMascot: signal("sulong"), fanTheme: signal("dual"), quietMode: signal(false),
    emitFanBurst() {}, playFanSound: async () => {},
    getCompanionNowPlaying: () => "", getCompanionNextEpisode: () => "",
    addBookmark: (input) => {
      bookmarks.push(input);
      return { id: `b${bookmarks.length}`, ...input };
    },
    tagEpisodeMood: (input) => marked.push({ ...input, moodCounts: { ...(input.moodCounts || {}) } }),
    FAN_MOOD_META: {
      volt: { bookmarkLabel: "名场面", callLine: "这段好燃", sound: "volt", palette: ["#f00"] },
      coffee: { bookmarkLabel: "名场面", callLine: "喝口咖啡", sound: "coffee", palette: ["#0f0"] },
    },
    currentIndex: signal(0), dramaName: signal("剧名"),
    episodes: signal([{ title: "第 1 集" }]),
    getCurrentPlaybackTime: () => (surfaceMode.value === "video" ? 65.2 : null),
    playbackPhase: signal("playing"), sourceDetail, surfaceMode,
  });
  assert.deepEqual({ ...store.getCurrentEpisodeMoods() }, {});
  store.companionDuty.value = "pangbao";
  store.triggerCompanionCall("volt");
  store.triggerCompanionCall("volt");
  assert.equal(marked.length, 2);
  assert.deepEqual(marked[1].moodCounts, { volt: 2 }, "视频模式把本集绝对计数同步进票根");
  assert.equal(marked[1].companion, "pangbao");
  assert.equal(marked[1].dramaName, "剧名");
  assert.equal(marked[1].episodeTitle, "第 1 集");
  assert.equal(bookmarks.length, 2);
  assert.equal(bookmarks[0].timeSeconds, 65.2);

  surfaceMode.value = "iframe";
  const result = store.triggerCompanionCall("coffee");
  assert.equal(result.bookmarked, false);
  assert.equal(bookmarks.length, 2, "iframe 模式只写心情不造书签");
  assert.deepEqual(marked[2].moodCounts, { volt: 2, coffee: 1 });
  assert.deepEqual({ ...store.getCurrentEpisodeMoods() }, { volt: 2, coffee: 1 });
  assert.deepEqual({ ...store.episodeCallCounts.value["/d/1::0"] }, { volt: 2, coffee: 1 });

  const snapshot = store.getCurrentEpisodeMoods();
  snapshot.volt = 99;
  assert.equal(store.getCurrentEpisodeMoods().volt, 2, "返回副本，外部修改不污染计数");
});

test("嵌套浮层 Escape 只关闭栈顶，底层抽屉不被穿透", async () => {
  const keydownListeners = [];
  const win = {
    addEventListener: (type, listener) => {
      if (type === "keydown") keydownListeners.push(listener);
    },
    removeEventListener: (type, listener) => {
      const index = keydownListeners.indexOf(listener);
      if (index >= 0) keydownListeners.splice(index, 1);
    },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
  };
  const doc = {
    activeElement: null,
    body: { style: {}, classList: { add() {}, remove() {} } },
  };
  class FakeHTMLElement {}
  const registry = new Map();
  let activeKey = "";
  let refIndex = 0;
  let stateIndex = 0;
  const currentSlot = () => {
    let entry = registry.get(activeKey);
    if (!entry) {
      entry = { refs: [], states: [], effects: [], cleanups: [] };
      registry.set(activeKey, entry);
    }
    return entry;
  };
  const jsx = (type, props) => ({ type, props });
  const module = await loadClient("components/primitives/BottomSheet.tsx", ["BottomSheet", "hasOpenSheet"], {
    signal, window: win, document: doc, HTMLElement: FakeHTMLElement,
    _jsx: jsx, _jsxs: jsx, _Fragment: "fragment",
    useId: () => "test-heading",
    useRef: (initial) => {
      const entry = currentSlot();
      return (entry.refs[refIndex++] ||= { current: initial });
    },
    useEffect: (fn) => { currentSlot().effects.push(fn); },
    useState: (initial) => {
      const entry = currentSlot();
      const index = stateIndex++;
      if (!(index in entry.states)) {
        entry.states[index] = typeof initial === "function" ? initial() : initial;
      }
      return [entry.states[index], (next) => {
        entry.states[index] = typeof next === "function" ? next(entry.states[index]) : next;
      }];
    },
  });

  const mount = (key, title) => {
    activeKey = key;
    refIndex = 0;
    stateIndex = 0;
    const closes = [];
    module.BottomSheet({ open: true, title, onClose: () => closes.push(title), children: title });
    const entry = currentSlot();
    entry.cleanups.push(...entry.effects.map((fn) => fn()).filter(Boolean));
    entry.effects.length = 0;
    return closes;
  };
  const closesBottom = mount("bottom", "片单");
  const closesTop = mount("top", "票根预览");
  assert.equal(module.hasOpenSheet.value, true);

  const pressEscape = () => {
    let stopped = false;
    const event = {
      key: "Escape",
      stopImmediatePropagation() { stopped = true; },
      preventDefault() {},
    };
    for (const listener of [...keydownListeners]) {
      listener(event);
    }
    return stopped;
  };

  assert.equal(pressEscape(), true, "栈顶处理 Escape 后阻止继续传播");
  assert.deepEqual(Array.from(closesTop), ["票根预览"]);
  assert.deepEqual(Array.from(closesBottom), [], "底层片单抽屉保持打开");

  registry.get("top").cleanups.forEach((cleanup) => cleanup());
  pressEscape();
  assert.deepEqual(Array.from(closesBottom), ["片单"], "栈顶卸载后第二次 Escape 才关闭底层");
  registry.get("bottom").cleanups.forEach((cleanup) => cleanup());
  assert.equal(module.hasOpenSheet.value, false);
});

test("票根翻页、印章与同屏模式选中态静态样式回归", async () => {
  const css = await fs.readFile(path.join(ROOT, "src/client/styles/views.css"), "utf8");
  assert.doesNotMatch(css, /\.fan-ticket-switch\s*\{/, "旧悬浮翻页按钮已移除");
  assert.match(css, /\.fan-ticket-pager\s*\{[^}]*display:\s*grid/);
  assert.match(css, /\.fan-ticket-page-btn\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.fan-ticket-stamp\.is-pangbao\s*\{[^}]*color:\s*var\(--brand-purple-deep\)/);
  assert.match(css, /\.mascot-chat-mode\.is-active\s*\{[^}]*color:\s*var\(--ink-on-accent\)/);
  assert.match(css, /\.mascot-chat-portrait\.is-dual\s+\.mascot-chat-soundwave\s*\{[^}]*display:\s*none/);
  const journalSource = await fs.readFile(path.join(ROOT, "src/client/components/library/FanJournalTab.tsx"), "utf8");
  assert.doesNotMatch(journalSource, /fan-ticket-switch/, "手账不再渲染遮挡文案的悬浮翻页按钮");
  assert.match(journalSource, /fan-ticket-pager/, "翻页按钮移到票根下方");
  assert.match(journalSource, /fan-ticket-stamps/, "印章与立绘分区渲染");
});

test("聊天三模式条、双宝独立气泡、逐段朗读与剧情感知标签可取消", async () => {
  const dual = await loadClient("features/dualChat.ts", [
    "parseDualSegments", "stripDualPrefixes", "DUAL_SPEAKER_NAMES",
  ]);
  const hooks = componentHooks();
  const calls = [];
  const activeChatMode = signal("dual_theater");
  const chatWatchContext = signal({ dramaName: "剧名", episodeTitle: "第 1 集", progressText: "看到 01:05" });
  const chatHistories = signal({
    sulong: [],
    pangbao: [],
    dual: [{ id: "a1", role: "assistant", content: "[素龙]: 这段我陪你喊\n[胖宝]: 水递给你" }],
  });
  class HTMLElement {
    isConnected = true;
    focus() {}
  }
  const { MascotChatSheet } = await loadClient("components/chat/MascotChatSheet.tsx", ["MascotChatSheet"], {
    ...hooks.bindings,
    window: { requestAnimationFrame: () => 1, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {} },
    document: { activeElement: null, body: { style: { overflow: "" } } },
    HTMLElement,
    MASCOT_QUICK_PROMPTS: { sulong: ["你好"], pangbao: ["你好"] },
    chatOpen: signal(true), activePersona: signal("sulong"), activeChatMode,
    PERSONAS: {
      sulong: { name: "素龙", title: "和素龙聊聊", avatar: "/s.png", greeting: "", placeholder: "" },
      pangbao: { name: "胖宝", title: "和胖宝聊聊", avatar: "/p.png", greeting: "", placeholder: "" },
    },
    DUAL_PERSONA: { name: "双宝", title: "双宝同屏陪你看", avatar: "/s.png", greeting: "", placeholder: "" },
    chatHistories, chatWatchContext,
    chatBusy: signal(false), chatPageBusy: signal(false), chatStatus: signal({ text: "", tone: "" }),
    pendingImages: signal([]), speakingMessageId: signal("a1-sulong-0"), speechSupported: signal(true),
    MAX_USER_IMAGES: 4, closeChat() {}, stopChatGeneration() {},
    switchChatPersona() {}, switchChatMode: (mode) => { calls.push(["mode", mode]); activeChatMode.value = mode; },
    dismissChatWatchContext: () => { calls.push(["dismiss"]); chatWatchContext.value = null; },
    toggleSpeakMessage: (message) => calls.push(["speak-message", message.id]),
    toggleSpeakSegment: (id, text) => calls.push(["speak-segment", id, text]),
    sendChatMessage() {}, clearChatConversation() {},
    parseDualSegments: dual.parseDualSegments,
    stripDualPrefixes: dual.stripDualPrefixes,
    DUAL_SPEAKER_NAMES: dual.DUAL_SPEAKER_NAMES,
  });
  const tree = MascotChatSheet();
  const modeTabs = nodes(tree, (entry) => entry.props?.role === "tab");
  assert.equal(modeTabs.length, 3);
  assert.deepEqual(modeTabs.map((tab) => text(tab)), ["素龙", "胖宝", "双宝同屏"]);
  assert.equal(modeTabs[2].props["aria-selected"], true);
  const bubbles = nodes(tree, (entry) => entry.props?.class?.includes("mascot-chat-dual-bubble"));
  assert.equal(bubbles.length, 2);
  assert.match(bubbles[0].props.class, /is-sulong/);
  assert.match(bubbles[1].props.class, /is-pangbao/);
  const speakButtons = nodes(tree, (entry) => entry.props?.class?.includes("mascot-chat-speak"));
  assert.equal(speakButtons.length, 2, "每个双宝气泡都有独立朗读按钮");
  assert.match(speakButtons[0].props["aria-label"], /停止朗读素龙/);
  const watchTag = node(tree, (entry) => entry.props?.class === "mascot-chat-watch-context");
  assert.match(text(watchTag), /🎬 结合当前：《剧名》第 1 集/);
  node(watchTag, (entry) => entry.props?.class === "mascot-chat-watch-context-close").props.onClick();
  assert.deepEqual(calls.find((entry) => entry[0] === "dismiss"), ["dismiss"]);
  node(tree, (entry) => text(entry) === "双宝同屏").props.onClick();
  assert.deepEqual(calls.find((entry) => entry[0] === "mode"), ["mode", "dual_theater"]);

  activeChatMode.value = "single";
  hooks.reset();
  const singleTree = MascotChatSheet();
  assert.equal(node(singleTree, (entry) => entry.props?.role === "tab" && entry.props["aria-selected"] === true).props["aria-selected"], true);
  assert.equal(nodes(singleTree, (entry) => entry.props?.class?.includes("mascot-chat-dual-bubble")).length, 0);
});

test("双宝聊天请求固定 persona=sulong + mode=dual_theater，第三条历史纯内存隔离", async () => {
  const requests = [];
  const store = await loadClient("stores/chat.ts", [
    "chatHistories", "activeChatMode", "activePersona", "chatWatchContext", "chatBusy",
    "chatOpen", "chatStatus", "switchChatMode", "openChat", "sendChatMessage", "closeChat",
  ], {
    token: signal("test"), authSessionSerial: signal(1),
    document: { body: { classList: { add() {}, remove() {} } }, dispatchEvent() {} },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
    readChatHistories: () => ({ sulong: [], pangbao: [], dual: [] }),
    persistChatHistories() {},
    createSpeechController: () => ({ isSupported: () => false, stop() {}, isSpeaking: () => false, speak() { return true; } }),
    confirmAction: async () => true,
    normalizeHistory: (messages) => messages,
    apiRequest: async (url, options) => { requests.push({ url, body: options.body }); return { ok: true }; },
    consumeSse: async (_response, handlers) => {
      handlers.delta({ content: "[素龙]: 这段好燃\n[胖宝]: 我给你递水" });
      handlers.done();
    },
  });
  store.chatOpen.value = true;
  store.activeChatMode.value = "dual_theater";
  store.activePersona.value = "pangbao";
  store.chatWatchContext.value = { dramaName: "剧名", episodeTitle: "第 1 集", progressText: "看到 01:05" };
  await store.sendChatMessage("  一起看  ");
  assert.equal(requests[0].url, "/api/chat");
  assert.equal(requests[0].body.persona, "sulong", "绝不能发 persona=dual");
  assert.equal(requests[0].body.mode, "dual_theater");
  assert.deepEqual(Array.from(requests[0].body.watchContext ? Object.keys(requests[0].body.watchContext) : []), [
    "dramaName", "episodeTitle", "progressText",
  ]);
  assert.equal(requests[0].body.messages[0].content, "一起看");
  assert.equal(store.chatHistories.value.dual.length, 2);
  assert.equal(store.chatHistories.value.dual.at(-1).content, "[素龙]: 这段好燃\n[胖宝]: 我给你递水");
  assert.equal(store.chatHistories.value.sulong.length, 0);
  assert.equal(store.chatHistories.value.pangbao.length, 0, "双宝历史不会污染单角色历史");

  store.switchChatMode("single");
  await store.sendChatMessage("单聊");
  assert.equal(requests[1].body.persona, "pangbao");
  assert.equal(requests[1].body.mode, undefined);
  assert.deepEqual(requests[1].body.watchContext, {
    dramaName: "剧名", episodeTitle: "第 1 集", progressText: "看到 01:05",
  }, "单聊同样携带当前剧集上下文，不再静默丢弃");
  assert.equal(store.chatHistories.value.pangbao.length, 2);
  store.closeChat();
  assert.equal(store.chatWatchContext.value, null);
});

test("票根 Canvas 固定 750×1280、测量截断、同源立绘与离屏释放", async () => {
  const drawCalls = [];
  const paintOps = [];
  const surface = {};
  const context = new Proxy(surface, {
    get(target, key) {
      if (key === "measureText") return (value) => ({ width: String(value).length * 10 });
      if (key === "canvas") return { width: 750, height: 1280 };
      if (typeof target[key] === "function") return target[key];
      return (...args) => {
        drawCalls.push(String(key));
        paintOps.push({
          name: String(key), args, fillStyle: target.fillStyle,
          strokeStyle: target.strokeStyle, textAlign: target.textAlign, globalAlpha: target.globalAlpha,
        });
        return undefined;
      };
    },
    set(target, key, value) { target[key] = value; return true; },
  });
  const canvas = {
    width: 750, height: 1280,
    getContext: () => context,
    toDataURL: () => "data:image/png;base64,AAAA",
    toBlob: (callback) => callback(new Blob(["png"], { type: "image/png" })),
  };
  const images = [];
  class FakeImage {
    set src(value) { this._src = value; images.push(value); this.onload?.(); }
    get src() { return this._src; }
  }
  const module = await loadClient("features/ticketCanvas.ts", [
    "TICKET_CANVAS_WIDTH", "TICKET_CANVAS_HEIGHT", "fitCanvasText", "drawTicketCard", "generateTicketImage",
  ], {
    document: { fonts: { ready: Promise.resolve() }, createElement: () => canvas },
    Image: FakeImage,
    setTimeout: (fn) => { fn(); return 1; },
    FAN_MOOD_META: {
      volt: { emoji: "⚡", shortLabel: "高能", bookmarkLabel: "名场面", color: "#ffb703" },
      coffee: { emoji: "☕", shortLabel: "发糖", bookmarkLabel: "名场面", color: "#ff4f9a" },
      leaf: { emoji: "🍃", shortLabel: "爆笑", bookmarkLabel: "名场面", color: "#52b788" },
      tissue: { emoji: "🌙", shortLabel: "泪目", bookmarkLabel: "名场面", color: "#8ecae6" },
    },
    FAN_MOOD_ORDER: ["volt", "coffee", "leaf", "tissue"],
  });
  assert.equal(module.TICKET_CANVAS_WIDTH, 750);
  assert.equal(module.TICKET_CANVAS_HEIGHT, 1280);
  assert.equal(module.fitCanvasText({ measureText: (value) => ({ width: String(value).length * 10 }) }, "123456789", 50), "1234…");
  assert.equal(module.fitCanvasText({ measureText: () => ({ width: 10 }) }, "短", 60), "短");
  const ticket = {
    id: "t1", serialNo: "NO.0917-0327-001", dramaName: "很长的剧名".repeat(20),
    episodeTitle: "第 1 集", watchedAt: Date.now(), slotLabel: "深夜档 23:00",
    companion: "dual", moods: { volt: 2, coffee: 1 }, note: "",
  };
  const image = await module.generateTicketImage(ticket);
  assert.equal(image.dataUrl.startsWith("data:image/png"), true);
  assert.equal(image.fileName.endsWith(".png"), true);
  assert.ok(drawCalls.includes("fillText"));
  assert.ok(images.length >= 2);
  assert.equal(images.every((src) => src.startsWith("/assets/")), true, "只加载同源立绘");
  assert.equal(canvas.width, 0, "导出后释放离屏画布");
  assert.equal(canvas.height, 0);

  const mascotFills = paintOps.filter((op) => op.name === "fillRect" && op.args[1] === 500 && op.args[2] === 168);
  assert.deepEqual(Array.from(mascotFills, (op) => op.fillStyle), ["#ffd8e9", "#efe3ff"], "双宝头像底色分别为粉与紫");
  const stampTranslates = paintOps.filter((op) => op.name === "translate" && op.args[1] === 756);
  assert.equal(stampTranslates.length, 3);
  const stampCenter = stampTranslates.reduce((sum, op) => sum + op.args[0], 0) / stampTranslates.length;
  assert.ok(Math.abs(stampCenter - 375) < 0.001, "印章独立成行且整体居中");
  const bars = paintOps.filter((op) => op.name === "fillRect" && op.args[1] === 1118 && op.args[3] === 64);
  assert.ok(bars.length > 0);
  const barLeft = Math.min(...bars.map((op) => op.args[0]));
  const barRight = Math.max(...bars.map((op) => op.args[0] + op.args[2]));
  assert.ok(Math.abs(barLeft + barRight - 750) < 0.001, "条码整体水平居中");
  const moodLabels = paintOps.filter((op) => op.name === "fillText").map((op) => String(op.args[0]));
  assert.ok(moodLabels.includes("⚡ 高能 ×2"));
  assert.ok(moodLabels.includes("☕ 发糖 ×1"));
  assert.ok(
    paintOps.some((op) => op.name === "fill" && op.fillStyle === "#ffb703" && op.globalAlpha === 0.16),
    "心情贴纸使用淡色药丸底",
  );
  assert.ok(paintOps.some((op) => op.name === "stroke" && op.strokeStyle === "#ffb703"));
  const reviewLabelOp = paintOps.find((op) => op.name === "fillText" && op.args[0] === "纪念短评");
  assert.ok(reviewLabelOp);
  assert.equal(reviewLabelOp.textAlign, "left", "心情贴纸绘制后恢复左对齐，短评标题不被居中裁切");
  const reviewNoteOp = paintOps.find((op) => op.name === "fillText" && String(op.args[0]).startsWith("这一集的光"));
  assert.ok(reviewNoteOp);
  assert.equal(reviewNoteOp.textAlign, "left", "纪念短评正文保持左对齐");

  paintOps.length = 0;
  module.drawTicketCard(context, { ...ticket, moods: {} }, { sulong: null, pangbao: null });
  const emptyOp = paintOps.find((op) => op.name === "fillText" && String(op.args[0]).includes("还没有心情贴纸"));
  assert.ok(emptyOp, "无心情时绘制空态提示");
  assert.equal(emptyOp.args[1], 375, "空态提示水平居中");
  assert.equal(emptyOp.textAlign, "center");

  const noDocument = await loadClient("features/ticketCanvas.ts", ["generateTicketImage"], {
    FAN_MOOD_META: {}, FAN_MOOD_ORDER: [],
  });
  await assert.rejects(noDocument.generateTicketImage(ticket), /画不出票根/);
});
