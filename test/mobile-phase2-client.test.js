"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const vm = require("node:vm");
const { signal, effect, computed, batch } = require("@preact/signals");
const ROOT = path.resolve(__dirname, "..");

async function loadClient(file, names, bindings = {}) {
  const { transformWithOxc } = await import("vite");
  const source = await fs.readFile(path.join(ROOT, "src/client", file), "utf8");
  const { code } = await transformWithOxc(source, file, { jsx: { runtime: "automatic", importSource: "preact" } });
  const executable = code.replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/\bexport (?=(?:async )?(?:function|const|class))/g, "");
  const context = vm.createContext({ signal, effect, computed, batch, console, URL, URLSearchParams, AbortController, ...bindings });
  vm.runInContext(`${executable}\nglobalThis.result = { ${names.join(", ")} };`, context, { filename: file });
  return context.result ?? context.globalThis?.result;
}

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

class Events {
  listeners = new Map();
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  fire(type, data = {}) { for (const fn of this.listeners.get(type) || []) fn({ type, ...data }); }
  get count() { return [...this.listeners.values()].reduce((sum, entries) => sum + entries.size, 0); }
}

function componentHooks() {
  const refs = [], effects = [], states = [], memos = [];
  let refIndex = 0, stateIndex = 0, memoIndex = 0;
  const jsx = (type, props) => ({ type, props });
  return {
    refs, effects, states,
    reset() { refIndex = 0; stateIndex = 0; memoIndex = 0; effects.length = 0; },
    bindings: {
      _jsx: jsx, _jsxs: jsx, _Fragment: "fragment", useId: () => "test-id",
      useRef: (initial) => refs[refIndex++] ||= { current: initial },
      useEffect: (fn) => { effects.push(fn); },
      useMemo: (fn, deps) => {
        const index = memoIndex++;
        if (!memos[index] || deps.some((dep, position) => dep !== memos[index].deps[position])) memos[index] = { deps, value: fn() };
        return memos[index].value;
      },
      useState: (initial) => {
        const index = stateIndex++;
        if (!(index in states)) states[index] = initial;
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
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

async function loadSearch(storage = memoryStorage(), apiRequest = async () => ({ results: [] })) {
  return loadClient("stores/search.ts", [
    "searchHistory", "readSearchHistory", "addSearchHistory", "removeSearchHistory", "clearSearchHistory",
    "searchDrama", "clearSearchResults", "searchKeyword", "searchHasSearched", "searchLoading", "searchResults",
  ], { localStorage: storage, apiRequest, triggerSearchEasterEgg() {} });
}

test("Phase 2 搜索历史 trim 去重、最近置顶、8 条上限、删除清空与刷新恢复", async () => {
  const storage = memoryStorage(), store = await loadSearch(storage);
  await store.searchDrama({ keyword: "   " });
  assert.equal(store.searchHistory.value.length, 0);
  for (let index = 0; index < 10; index++) await store.searchDrama({ keyword: `  搜索${index}  ` });
  assert.deepEqual(Array.from(store.searchHistory.value), ["搜索9", "搜索8", "搜索7", "搜索6", "搜索5", "搜索4", "搜索3", "搜索2"]);
  await store.searchDrama({ keyword: " 搜索5 " });
  assert.equal(store.searchHistory.value[0], "搜索5");
  assert.equal(store.searchHistory.value.length, 8);
  assert.equal(store.searchKeyword.value, "搜索5");
  const restored = await loadSearch(storage);
  assert.deepEqual(Array.from(restored.searchHistory.value), Array.from(store.searchHistory.value));
  store.removeSearchHistory(" 搜索5 ");
  assert.equal(store.searchHistory.value.includes("搜索5"), false);
  assert.equal(JSON.parse(storage.getItem("etp-search-history-v1")).length, 7);
  store.clearSearchResults();
  assert.equal(store.searchHistory.value.length, 7);
  store.clearSearchHistory();
  assert.equal(store.searchHistory.value.length, 0);
  assert.ok(storage.getItem("etp-search-history-v1") === null || storage.getItem("etp-search-history-v1") === "[]");
});

test("Phase 2 搜索历史坏数据、隐私模式、写入/删除失败静默降级且不记录重复未发起请求", async () => {
  for (const raw of ["{bad", "null", "{}", "42", '"text"']) {
    const store = await loadSearch(memoryStorage({ "etp-search-history-v1": raw }));
    assert.equal(store.searchHistory.value.length, 0, raw);
  }
  const deniedGlobal = Object.defineProperty({}, "localStorage", { get() { throw Error("SecurityError"); } });
  const denied = await loadClient("stores/search.ts", ["searchHistory", "addSearchHistory", "clearSearchHistory"], { globalThis: deniedGlobal });
  assert.equal(denied.searchHistory.value.length, 0);
  assert.doesNotThrow(() => denied.addSearchHistory("隐私模式"));
  assert.equal(denied.searchHistory.value[0], "隐私模式");
  assert.doesNotThrow(() => denied.clearSearchHistory());
  const dirty = await loadSearch(memoryStorage({ "etp-search-history-v1": JSON.stringify([null, "", 3, " A ", {}, "A", "B"]) }));
  assert.deepEqual(Array.from(dirty.searchHistory.value), ["A", "B"]);
  const broken = await loadSearch({ getItem() { throw Error("denied"); }, setItem() { throw Error("quota"); }, removeItem() { throw Error("denied"); } });
  await broken.searchDrama({ keyword: "SANCTUARY" });
  assert.equal(broken.searchHistory.value[0], "SANCTUARY");
  assert.doesNotThrow(() => broken.removeSearchHistory("SANCTUARY"));
  assert.doesNotThrow(() => broken.clearSearchHistory());
  let finish, requests = 0;
  const store = await loadSearch(memoryStorage(), () => { requests++; return new Promise((resolve) => { finish = resolve; }); });
  const pending = store.searchDrama({ keyword: "同一关键词" });
  store.addSearchHistory("其他关键词");
  await store.searchDrama({ keyword: " 同一关键词 " });
  assert.equal(requests, 1);
  assert.equal(store.searchHistory.value[0], "其他关键词", "被去重请求不会重新置顶历史");
  finish({ results: [] }); await pending;
});

test("Phase 2 SearchView 精确空态、最多三条续播、历史独立操作与片单数量徽章", async () => {
  const hooks = componentHooks(), storage = memoryStorage(), store = await loadSearch(storage);
  store.addSearchHistory("SANCTUARY"); store.addSearchHistory("黎明换来什么");
  const selected = [], searches = [];
  let libraryOpens = 0, loads = 0;
  const bindings = {
    ...hooks.bindings, ...store, searchPagination: signal({}), searchPagingBusy: signal(false), searchMessage: signal({ text: "" }),
    selectedResultDetailUrl: signal(""), libraryTotalCount: signal(5), watchlist: signal([]), togglingWatchlistUrls: signal([]),
    recentBusyId: signal(""), recentLoading: signal(false), watchlistLoading: signal(false), recentMessage: signal({ text: "" }),
    recentPlays: signal(Array.from({ length: 5 }, (_, index) => ({ id: `id${index}`, dramaName: `剧${index}`, episodeTitle: `第${index + 1}集`, progressSeconds: 30, durationSeconds: 120 }))),
    isWatchlisted: () => false, isWatchlistToggling: () => false, openVodSourceSheet() {}, ActionMenu: "menu", SearchSkeletonList: "skeleton",
    searchDrama: (options) => { searches.push(options.keyword); return store.searchDrama(options); },
    loadRecentPlays: () => { loads++; }, loadWatchlist: () => { loads++; },
    openLibrarySheet: () => { libraryOpens++; }, selectRecentPlay: (item) => selected.push(item),
  };
  const { SearchView } = await loadClient("components/search/SearchView.tsx", ["SearchView"], bindings);
  let tree = SearchView();
  const cards = nodes(tree, (entry) => entry.props?.class?.startsWith("search-recent-card") && entry.type === "button");
  assert.equal(cards.length, 3);
  assert.match(text(cards[0]), /剧0第1集/);
  assert.match(text(cards[0]), /00:30 \/ 02:00/);
  assert.equal(node(cards[0], (entry) => entry.props?.class === "search-recent-progress-fill").props.style["--progress-width"], "25%");
  cards[0].props.onClick();
  assert.equal(selected[0], bindings.recentPlays.value[0]);
  const badge = node(tree, (entry) => entry.props?.class === "library-trigger-badge");
  assert.equal(text(badge), "5");
  const libraryButton = node(tree, (entry) => entry.props?.class?.includes("btn-library-trigger"));
  assert.match(libraryButton.props["aria-label"], /5/);
  libraryButton.props.onClick();
  node(tree, (entry) => entry.type === "button" && text(entry) === "全部片单").props.onClick();
  assert.equal(libraryOpens, 2);
  node(tree, (entry) => entry.props?.["aria-label"] === "删除搜索历史 SANCTUARY").props.onClick();
  assert.equal(searches.length, 0);
  assert.deepEqual(Array.from(store.searchHistory.value), ["黎明换来什么"]);
  node(tree, (entry) => entry.props?.["aria-label"] === "搜索 黎明换来什么").props.onClick();
  assert.equal(store.searchKeyword.value, "黎明换来什么");
  assert.deepEqual(searches, ["黎明换来什么"]);
  await flush(); store.clearSearchResults();
  const render = () => { hooks.reset(); return SearchView(); };
  store.searchKeyword.value = "正在输入尚未搜索";
  tree = render();
  assert.ok(node(tree, (entry) => entry.props?.class === "search-empty-state"));
  node(tree, (entry) => entry.type === "button" && text(entry) === "清空历史").props.onClick();
  assert.equal(store.searchHistory.value.length, 0);
  for (const blocker of [store.searchLoading, store.searchHasSearched]) {
    blocker.value = true; tree = render();
    assert.equal(node(tree, (entry) => entry.props?.class === "search-empty-state"), undefined);
    blocker.value = false;
  }
  store.searchResults.value = [{ title: "结果", detailUrl: "result" }];
  tree = render();
  assert.equal(node(tree, (entry) => entry.props?.class === "search-empty-state"), undefined);
  store.searchResults.value = []; bindings.recentBusyId.value = "id0"; bindings.recentMessage.value = { text: "续播失败", tone: "warn" };
  tree = render();
  assert.equal(node(tree, (entry) => entry.props?.class === "search-recent-card is-busy").props.disabled, true);
  assert.match(text(tree), /续播失败/);
  bindings.libraryTotalCount.value = 0; bindings.recentPlays.value = [];
  tree = render();
  assert.equal(node(tree, (entry) => entry.props?.class === "library-trigger-badge"), undefined);
  assert.equal(node(tree, (entry) => entry.props?.class === "search-recent-section"), undefined);
  hooks.effects.forEach((fn) => fn());
  assert.equal(loads, 2, "首页按需同步最近播放与待看列表");
});

async function loadEpisodeSelection() {
  const state = { currentSourceId: signal("a"), dramaName: signal("剧集"), sourceDetail: signal({ detailUrl: "drama-a" }) };
  const store = await loadClient("stores/episodeSelection.ts", [
    "episodeSortOrder", "episodeFilter", "getEpisodeNumber", "getVisibleEpisodeIndices", "setEpisodeFilter",
    "clearEpisodeFilter", "toggleEpisodeSort", "resetEpisodeSelection", "mountEpisodeSelectionReset",
  ], state);
  return { ...store, ...state };
}

test("Phase 2 选集按实际集号排序、筛选保持真实下标，并只在剧集/播放源变化重置", async () => {
  const store = await loadEpisodeSelection();
  const episodes = [
    { number: 15, title: "第15集 Finale" }, { number: 2, title: "第二集" },
    { number: 30, title: "Bonus FINALE" }, { number: 0, title: "特别篇" },
  ];
  const indices = (...args) => Array.from(store.getVisibleEpisodeIndices(episodes, ...args));
  assert.deepEqual(indices("asc", ""), [1, 3, 0, 2]);
  assert.deepEqual(indices("desc", ""), [2, 0, 3, 1]);
  assert.deepEqual(indices("asc", " 15 "), [0]);
  assert.deepEqual(indices("desc", "finale"), [2, 0]);
  assert.deepEqual(indices("asc", "4"), [3]);
  assert.deepEqual(indices("asc", "第15集"), [0]);
  assert.deepEqual(indices("asc", "没有此集"), []);
  assert.equal(episodes[0].number, 15, "不能改变原始播放顺序");
  const dispose = store.mountEpisodeSelectionReset();
  store.toggleEpisodeSort(); store.setEpisodeFilter("15");
  assert.equal(store.episodeSortOrder.value, "desc");
  store.sourceDetail.value = { detailUrl: "drama-a", other: true };
  assert.equal(store.episodeSortOrder.value, "desc");
  assert.equal(store.episodeFilter.value, "15");
  store.currentSourceId.value = "b";
  assert.equal(store.episodeSortOrder.value, "asc");
  assert.equal(store.episodeFilter.value, "");
  store.toggleEpisodeSort(); store.setEpisodeFilter("finale");
  store.sourceDetail.value = { detailUrl: "drama-b" };
  assert.equal(store.episodeSortOrder.value, "asc");
  assert.equal(store.episodeFilter.value, "");
  store.setEpisodeFilter("15"); store.clearEpisodeFilter();
  assert.equal(store.episodeFilter.value, "");
  dispose(); store.toggleEpisodeSort(); store.dramaName.value = "另一部";
  assert.equal(store.episodeSortOrder.value, "desc");
});

test("Phase 2 选集工具在长剧显示有标签的筛选框，支持正倒序及清除", async () => {
  const store = await loadEpisodeSelection(), hooks = componentHooks(), episodes = signal(Array(12).fill({}));
  const { EpisodeControls } = await loadClient("components/player/EpisodeControls.tsx", ["EpisodeControls"], { ...hooks.bindings, ...store, episodes });
  let tree = EpisodeControls({});
  assert.equal(nodes(tree, (entry) => entry.type === "input").length, 0);
  episodes.value = Array(13).fill({});
  tree = EpisodeControls({});
  const label = node(tree, (entry) => entry.type === "label");
  assert.match(text(label), /筛选选集/);
  node(tree, (entry) => entry.type === "input").props.onInput({ currentTarget: { value: "15" } });
  assert.equal(store.episodeFilter.value, "15");
  node(tree, (entry) => entry.props?.["aria-label"] === "清除选集筛选").props.onClick();
  assert.equal(store.episodeFilter.value, "");
  node(tree, (entry) => entry.props?.class?.includes("episode-sort-toggle")).props.onClick();
  assert.equal(store.episodeSortOrder.value, "desc");
});

test("Phase 2 虚拟列表点击、高亮、状态、长按及已看全部映射真实下标", async () => {
  const store = await loadEpisodeSelection(), hooks = componentHooks(), timers = new Map();
  let timerId = 0, options, destroyed = 0;
  const updates = [], actives = [], played = [], marked = new Set();
  class Element extends Events {
    dataset = {}; attributes = new Map(); children = [];
    classList = { toggle: (key, value) => this.attributes.set(key, value) };
    setAttribute(key, value) { this.attributes.set(key, value); }
    removeAttribute(key) { this.attributes.delete(key); }
    append(...children) { this.children.push(...children); }
    closest() { return this; }
  }
  const document = { createElement: () => new Element() };
  const list = Object.assign(new Element(), { ownerDocument: document });
  const window = {
    setTimeout: (fn) => { timers.set(++timerId, fn); return timerId; }, clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
  };
  const episodes = signal([
    { number: 15, title: "Part 15", url: "https://example.com/15.mp4" },
    { number: 2, title: "首集", url: "https://example.com/2.mp4" },
    { number: 30, title: "Part 30", url: "https://example.com/30.mp4" },
  ]);
  store.episodeSortOrder.value = "desc"; store.episodeFilter.value = "part";
  marked.add(JSON.stringify(["drama-a", "a", 0]));
  const bindings = {
    ...hooks.bindings, ...store, Element, window, document, episodes,
    currentIndex: signal(0), episodesLoading: signal(false), episodesLoadingMessage: signal("加载中"), episodeStatusMap: signal({ 2: "error" }),
    createDeviceWatchedStore: () => ({ has: (key) => marked.has(key), set: (key, value) => value ? marked.add(key) : marked.delete(key) }),
    mountVirtualEpisodeList: (_, config) => {
      options = config;
      return { setActive: (index) => actives.push(index), update: (index) => updates.push(index), refresh() {}, destroy() { destroyed++; } };
    },
    playEpisode: (...args) => played.push(args), safeActionUrl: (url) => url, shareEpisodeAddress: async () => "copied",
    showToast() {}, ActionMenu: "menu", EpisodeSkeletonGrid: "skeleton",
  };
  const { EpisodeGrid } = await loadClient("components/player/EpisodeGrid.tsx", ["EpisodeGrid"], bindings);
  let tree = EpisodeGrid({ visible: true });
  hooks.refs[0].current = list;
  const cleanups = hooks.effects.map((fn) => fn());
  assert.equal(options.count, 2);
  assert.equal(options.activeIndex, 1);
  assert.equal(actives.at(-1), 1);
  assert.deepEqual(updates, [0]);
  options.onActivate(0);
  assert.deepEqual(played, [[2, true]]);
  const active = options.createItem(1);
  assert.equal(active.children[0].textContent, "15");
  options.updateItem(active, 1);
  assert.equal(active.attributes.get("aria-current"), "true");
  assert.equal(active.dataset.watched, "true");
  const last = options.createItem(0); last.dataset.index = "0";
  options.updateItem(last, 0);
  assert.equal(last.dataset.state, "error");
  assert.equal(last.attributes.get("aria-selected"), "false");
  list.fire("contextmenu", { target: last, clientX: 1, clientY: 2, preventDefault() {} });
  hooks.reset(); tree = EpisodeGrid({ visible: true });
  let menu = node(tree, (entry) => entry.type === "menu");
  assert.equal(menu.props.open, true);
  assert.match(menu.props.title, /第 30 集/);
  menu.props.items[1].onSelect();
  assert.ok(marked.has(JSON.stringify(["drama-a", "a", 2])));
  assert.equal(updates.at(-1), 0);
  list.fire("pointerdown", { target: last, pointerType: "touch", clientX: 3, clientY: 4 });
  for (const fn of timers.values()) fn(); timers.clear();
  list.fire("pointerup");
  let prevented = false;
  list.fire("click", { preventDefault() { prevented = true; }, stopImmediatePropagation() {} });
  assert.equal(prevented, true, "长按后不能连带播放");
  assert.equal(hooks.states[0].episodeIndex, 2);
  store.episodeFilter.value = "2";
  hooks.reset(); tree = EpisodeGrid({ visible: true });
  menu = node(tree, (entry) => entry.type === "menu");
  assert.equal(menu.props.open, false, "筛选变化立即使旧菜单失效");
  cleanups.forEach((fn) => fn?.());
  assert.equal(list.count, 0); assert.equal(destroyed, 1);
  const nextCleanups = hooks.effects.map((fn) => fn());
  assert.equal(options.count, 1);
  assert.equal(options.activeIndex, -1, "当前集被过滤掉不高亮其他集");
  options.onActivate(0);
  assert.deepEqual(played.at(-1), [1, true]);
  nextCleanups.forEach((fn) => fn?.());
  store.episodeFilter.value = "没有匹配";
  hooks.reset(); tree = EpisodeGrid({ visible: true });
  assert.match(text(tree), /没有找到匹配的剧集/);
  assert.equal(nodes(tree, (entry) => entry.props?.role === "listbox").length, 0);
});

const PLAYER_EXPORTS = [
  "playbackRate", "setPlaybackRate", "restorePlaybackRate", "handleMediaRateChange", "PLAYBACK_RATE_PRESETS",
  "playPreviousEpisode", "playNextEpisode", "playEpisode", "openSearchPage", "seekBySeconds", "seekToSeconds",
  "getCurrentPlaybackTime", "canSeekPlayback",
  "registerMediaPlayer", "registeredMediaPlayer", "currentIndex", "currentSourceId", "episodes",
  "surfaceMode", "playbackPhase", "playbackReady", "showRecoveryActions", "episodeSheetOpen", "nowTitle", "dramaName",
  "handlePlaybackError", "mountPlayerDocumentTitle", "sourceStatus", "sourceDetail",
  "handleMediaTimeUpdate", "handlePlaybackEnded",
];

async function loadPlayer(storage = memoryStorage(), options = {}) {
  const media = { playbackRate: 1, currentTime: 20, duration: 100, readyState: 4 };
  const player = Object.assign(new Events(), {
    playbackRate: 1, currentTime: 20, duration: 100, paused: true, muted: false,
    dataset: {}, provider: { video: media }, state: { canSeek: true },
    play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; },
  });
  const loads = [], requests = [], sought = [];
  player.remoteControl = { seek: (time) => { sought.push(time); media.currentTime = time; } };
  const route = signal("play"), document = { title: "" };
  const fanCalls = { bursts: [], tickets: [], toasts: [], libraryTabs: [] };
  const companionDuty = signal("dual");
  let currentMoods = {};
  const bindings = {
    localStorage: storage, document, route, setRoute(nextRoute) { route.value = nextRoute; },
    closeLibrarySheet() {}, openLibrarySheet(tab) { fanCalls.libraryTabs.push(tab); },
    closeVodSourceSheet() {}, quietMode: signal(false),
    companionDuty, getCurrentEpisodeMoods: () => ({ ...currentMoods }),
    emitFanBurst(options) { fanCalls.bursts.push(options); },
    issueTicket(options) { fanCalls.tickets.push(options); },
    showToast(text, tone, options) { fanCalls.toasts.push({ text, tone, options }); },
    STORAGE_KEYS: { currentEpisode: "episode-index" }, token: signal("test"), authSessionSerial: signal(1),
    createTimeoutMonitor: () => ({ start() {}, stop() {} }),
    clearUnifiedMediaSource() { media.playbackRate = 1; player.playbackRate = 1; options.onClear?.(); },
    createSourceQualitySession: () => ({ observe() {}, failure() {}, dispose() {} }),
    clearPlaybackSuppression() {}, getRecentClearGeneration: () => 0,
    isPlaybackSuppressedForUrl: () => false, isRecentWriteBlocked: () => false,
    saveCurrentEpisode() {}, beginPlaybackIntent: () => 1, isCurrentPlaybackIntent: () => true,
    getHlsMediaUrl: () => "", findDyttCloudFallback: () => null,
    readPlaybackProgress: options.readPlaybackProgress || (() => null),
    recentPlays: signal([]), normalizeRecentPlays: () => [],
    enqueueRecentMutation: async () => {},
    apiRequest: async (url) => { requests.push(url); return { items: [] }; },
    loadUnifiedMediaPlayer: async () => ({
      setUnifiedMediaSource(target, url, callbacks) {
        target.dataset.playbackUrl = url;
        loads.push({ url, callbacks });
        if (!options.deferReady) callbacks.onReady();
      },
    }),
  };
  const store = await loadClient("stores/player.ts", PLAYER_EXPORTS, bindings);
  store.registerMediaPlayer(player);
  store.episodes.value = Array.from({ length: 3 }, (_, index) => ({ number: index + 1, title: `第 ${index + 1} 集`, url: `https://example.com/${index}.mp4` }));
  store.currentSourceId.value = "source-a";
  store.sourceDetail.value = { detailUrl: "https://example.com/drama", sources: [] };
  return {
    ...store, player, media, loads, requests, sought, route, document, storage, fanCalls,
    companionDuty, setCurrentMoods(moods) { currentMoods = moods || {}; },
  };
}

test("Phase 2 倍速读取验证范围，非法值及存储拒绝均回落 1", async () => {
  for (const [stored, expected] of [["0.5", 0.5], ["2.5", 2.5], ["1.25", 1.25], ["0.49", 1], ["2.51", 1], ["NaN", 1], ["Infinity", 1], ["null", 1], ["", 1]]) {
    const env = await loadPlayer(memoryStorage({ "etp-playback-rate-v1": stored }));
    assert.equal(env.playbackRate.value, expected, stored);
  }
  const env = await loadPlayer({ getItem() { throw Error("denied"); }, setItem() { throw Error("quota"); } });
  assert.equal(env.playbackRate.value, 1);
  assert.doesNotThrow(() => env.setPlaybackRate(1.5));
  assert.equal(env.playbackRate.value, 1.5);
  const missing = await loadPlayer(undefined);
  assert.equal(missing.playbackRate.value, 1);
});

test("Phase 2 倍速同步播放器和原生 video，切集/加载恢复且忽略过渡默认事件", async () => {
  let env;
  env = await loadPlayer(memoryStorage({ "etp-playback-rate-v1": "1.5" }), { deferReady: true, onClear: () => env.handleMediaRateChange() });
  assert.deepEqual(Array.from(env.PLAYBACK_RATE_PRESETS), [0.75, 1, 1.25, 1.5, 2]);
  await env.playEpisode(0, true, { resume: false });
  await flush();
  assert.equal(env.playbackRate.value, 1.5);
  env.loads[0].callbacks.onReady();
  assert.equal(env.player.playbackRate, 1.5);
  assert.equal(env.media.playbackRate, 1.5);
  env.setPlaybackRate(2);
  assert.equal(env.storage.getItem("etp-playback-rate-v1"), "2");
  env.media.playbackRate = 1.25;
  env.handleMediaRateChange();
  assert.equal(env.playbackRate.value, 1.25);
  assert.equal(env.player.playbackRate, 1.25);
  assert.equal(env.storage.getItem("etp-playback-rate-v1"), "1.25");
  env.playNextEpisode();
  await flush();
  assert.equal(env.playbackRate.value, 1.25);
  env.loads[1].callbacks.onReady();
  assert.equal(env.media.playbackRate, 1.25);
  assert.equal(env.currentIndex.value, 1);
  assert.equal(env.requests.length, 0, "切集不读取续播位置");
  env.setPlaybackRate(NaN);
  assert.equal(env.playbackRate.value, 1);
  assert.equal(env.storage.getItem("etp-playback-rate-v1"), "1");
  env.surfaceMode.value = "iframe";
  env.media.playbackRate = 2;
  env.handleMediaRateChange();
  assert.equal(env.playbackRate.value, 1);
});

test("Phase 2 上下集边界安全，合法切集强制从头播放且关闭选集抽屉", async () => {
  const env = await loadPlayer();
  env.playPreviousEpisode();
  await flush();
  assert.equal(env.loads.length, 0);
  env.episodeSheetOpen.value = true;
  env.playNextEpisode();
  await flush();
  assert.equal(env.currentIndex.value, 1);
  assert.equal(env.loads[0].callbacks.startTime, 0);
  assert.equal(env.loads[0].callbacks.autoplay, true);
  assert.equal(env.episodeSheetOpen.value, false);
  env.playPreviousEpisode();
  await flush();
  assert.equal(env.currentIndex.value, 0);
  env.currentIndex.value = 2;
  const count = env.loads.length;
  env.playNextEpisode();
  env.episodes.value = env.episodes.value.slice(0, 1);
  env.currentIndex.value = 0;
  env.playPreviousEpisode(); env.playNextEpisode();
  env.episodes.value = [];
  env.playPreviousEpisode(); env.playNextEpisode();
  env.currentIndex.value = -1;
  env.playNextEpisode();
  env.currentIndex.value = NaN;
  env.playPreviousEpisode();
  await flush();
  assert.equal(env.loads.length, count);
});

test("Phase 2 seek 约束视频模式、可播放可 seek 与有效数字，并钳制首尾", async () => {
  const env = await loadPlayer();
  assert.equal(env.seekBySeconds(90), false);
  env.playbackPhase.value = "ready";
  assert.equal(env.seekBySeconds(90), false, "媒体尚未就绪不可跳片头");
  env.playbackReady.value = true;
  assert.equal(env.seekBySeconds(90), true);
  assert.equal(env.sought.at(-1), 99);
  env.seekBySeconds(-200);
  assert.equal(env.sought.at(-1), 0);
  env.media.duration = NaN; env.media.currentTime = 20;
  env.seekBySeconds(90);
  assert.equal(env.sought.at(-1), 110);
  env.media.duration = Infinity;
  env.seekBySeconds(-1000);
  assert.equal(env.sought.at(-1), 0);
  env.media.duration = 0.5;
  env.seekBySeconds(90);
  assert.equal(env.sought.at(-1), 0);
  const count = env.sought.length;
  for (const value of [NaN, Infinity, -Infinity]) assert.equal(env.seekBySeconds(value), false);
  env.player.state.canSeek = false;
  assert.equal(env.seekBySeconds(10), false);
  env.player.state.canSeek = true; env.player.state.live = true;
  assert.equal(env.seekBySeconds(10), false);
  env.player.state.live = false; env.media.readyState = 0;
  assert.equal(env.seekBySeconds(10), false);
  env.media.readyState = 4; env.surfaceMode.value = "iframe";
  assert.equal(env.seekBySeconds(10), false);
  assert.equal(env.sought.length, count);
  env.surfaceMode.value = "video"; env.media.duration = 100; env.media.currentTime = 95;
  delete env.player.remoteControl;
  assert.equal(env.seekBySeconds(10), true);
  assert.equal(env.player.currentTime, 99);
  Object.defineProperty(env.player, "currentTime", { set() { throw Error("not ready"); } });
  assert.equal(env.seekBySeconds(10), false);
});

test("Phase 2 高能书签跳转严格走 remoteControl.seek 并限制在有效区间", async () => {
  const env = await loadPlayer();
  assert.equal(env.getCurrentPlaybackTime(), null, "未就绪时读不到播放时间");
  assert.equal(env.seekToSeconds(30), false, "未就绪时不能跳转");
  env.playbackReady.value = true;
  env.playbackPhase.value = "playing";
  assert.equal(env.getCurrentPlaybackTime(), 20);
  assert.equal(env.seekToSeconds(50), true);
  assert.equal(env.sought.at(-1), 50);
  env.seekToSeconds(-5);
  assert.equal(env.sought.at(-1), 0);
  env.seekToSeconds(500);
  assert.equal(env.sought.at(-1), 99, "跳转钳制到片尾前一秒");
  env.media.duration = NaN;
  env.seekToSeconds(500);
  assert.equal(env.sought.at(-1), 500);
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.equal(env.seekToSeconds(value), false);
  }
  env.surfaceMode.value = "iframe";
  assert.equal(env.getCurrentPlaybackTime(), null);
  assert.equal(env.seekToSeconds(10), false);
  env.surfaceMode.value = "video";
  env.player.state.canSeek = false;
  assert.equal(env.seekToSeconds(10), false);
  env.player.state.canSeek = true;
  env.media.duration = 100;
  delete env.player.remoteControl;
  assert.equal(env.seekToSeconds(40), true);
  assert.equal(env.player.currentTime, 40);
});

test("Phase 2 播到 85% 静默收票根，最后一集散场弹票根入口并撒彩带", async () => {
  const env = await loadPlayer(memoryStorage(), {
    readPlaybackProgress: () => ({ currentTime: env.media.currentTime, duration: env.media.duration }),
  });
  assert.ok(env.playEpisode);
  await env.playEpisode(0, true, { resume: false });
  await flush();
  env.loads[0].callbacks.onReady();
  env.companionDuty.value = "pangbao";
  env.setCurrentMoods({ volt: 3, coffee: 2 });
  env.playbackPhase.value = "playing";
  env.media.duration = 100;
  env.media.currentTime = 85;
  env.handleMediaTimeUpdate();
  assert.equal(env.fanCalls.tickets.length, 1);
  assert.equal(env.fanCalls.tickets[0].episodeTitle, "第 1 集");
  assert.equal(env.fanCalls.tickets[0].silent, true);
  assert.equal(env.fanCalls.tickets[0].companion, "pangbao", "自动票根沿用当前值班搭子");
  assert.deepEqual(env.fanCalls.tickets[0].moodCounts, { volt: 3, coffee: 2 });
  env.handleMediaTimeUpdate();
  assert.equal(env.fanCalls.tickets.length, 1, "同一集只自动收一次票根");
  env.media.duration = 40;
  env.media.currentTime = 39;
  // 时长不足 60 秒不自动收票根。
  const envShort = await loadPlayer(memoryStorage(), {
    readPlaybackProgress: () => ({ currentTime: 39, duration: 40 }),
  });
  await envShort.playEpisode(0, true, { resume: false });
  await flush();
  envShort.loads[0].callbacks.onReady();
  envShort.handleMediaTimeUpdate();
  assert.equal(envShort.fanCalls.tickets.length, 0);

  await env.playEpisode(2, true, { resume: false });
  await flush();
  env.loads.at(-1).callbacks.onReady();
  env.playbackPhase.value = "playing";
  env.media.duration = 100;
  env.media.currentTime = 100;
  env.handlePlaybackEnded();
  assert.equal(env.fanCalls.toasts.length, 1);
  assert.match(env.fanCalls.toasts[0].text, /全剧终/);
  assert.equal(env.fanCalls.libraryTabs.length, 0, "还没点快捷动作时不切手账");
  env.fanCalls.toasts[0].options.onAction();
  assert.deepEqual(env.fanCalls.libraryTabs, ["journal"]);
  assert.equal(env.fanCalls.bursts.at(-1).shape, "confetti");
  env.fanCalls.toasts.length = 0;
  env.handlePlaybackEnded();
  assert.equal(env.fanCalls.toasts.length, 0, "同一片尾只庆祝一次");
});

test("Phase 2 动态标题随路由和集数切换，播放错误恢复 idle，陈旧错误不污染当前集", async () => {
  const env = await loadPlayer();
  const dispose = env.mountPlayerDocumentTitle();
  assert.equal(env.document.title, "發發的放映室 · SANCTUARY");
  env.dramaName.value = "黎明换来什么";
  assert.equal(env.document.title, "黎明换来什么 · 第 1 集 - 發發的放映室");
  env.currentIndex.value = 1;
  env.nowTitle.value = "第 1 集 · 正在解析";
  assert.equal(env.document.title, "黎明换来什么 · 第 2 集 - 發發的放映室");
  env.episodes.value = []; env.nowTitle.value = "";
  assert.equal(env.document.title, "黎明换来什么 - 發發的放映室");
  env.route.value = "search";
  assert.equal(env.document.title, "發發的放映室 · SANCTUARY");
  dispose(); env.route.value = "play";
  assert.equal(env.document.title, "發發的放映室 · SANCTUARY");
  env.episodes.value = [{ title: "第 1 集", url: "https://example.com/0.mp4" }];
  env.currentIndex.value = 0; env.playbackPhase.value = "playing";
  env.handlePlaybackError({ index: 1, sourceId: "source-a", episodeUrl: "https://example.com/0.mp4" });
  assert.equal(env.playbackPhase.value, "playing");
  env.handlePlaybackError({ index: 0, sourceId: "source-a", episodeUrl: "https://example.com/0.mp4" });
  assert.equal(env.playbackPhase.value, "idle");
  assert.equal(env.showRecoveryActions.value, true);
  assert.ok(env.sourceStatus.value.text);
});

test("Phase 2 VideoSurface 订阅原生与 Vidstack 倍速事件并在卸载时清理", async () => {
  const hooks = componentHooks(), player = Object.assign(new Events(), { classList: { toggle() {} } });
  let rates = 0, registered, disposed = 0;
  const { VideoSurface } = await loadClient("components/player/VideoSurface.tsx", ["VideoSurface"], {
    ...hooks.bindings, AutoplayCountdown: "countdown", surfaceMode: signal("video"), iframeSrc: signal("about:blank"),
    currentIndex: signal(0), episodes: signal([{}, {}]),
    registerMediaPlayer: (value) => { registered = value; },
    mountPlayerEpisodeControls: () => ({ sync() {}, dispose() { disposed++; } }),
    mountTouchGestures: () => ({ destroy() { disposed++; } }), clearUnifiedMediaSource() {},
    handleMediaRateChange: () => { rates++; },
    handlePlaybackEnded() {}, handleMediaTimeUpdate() {}, handleMediaPause() {}, handleMediaSeekingOrWaiting() {}, handleMediaPlay() {},
  });
  const tree = VideoSurface();
  assert.equal(node(tree, (entry) => entry.type === "media-player").props["key-disabled"], true);
  hooks.refs[0].current = player;
  const cleanup = hooks.effects[0]();
  assert.equal(registered, player);
  player.fire("ratechange"); player.fire("rate-change");
  assert.equal(rates, 2);
  cleanup();
  assert.equal(player.count, 0);
  assert.equal(registered, null);
  assert.equal(disposed, 2);
});

test("Phase 2 播放页上下集禁用边界、倍速/跳片头按钮、片源自动可见与监听清理", async () => {
  const hooks = componentHooks(), calls = [];
  const bindings = {
    ...hooks.bindings, dramaName: signal("测试剧"), episodes: signal([{ number: 1, title: "首集" }, { number: 2, title: "末集" }]),
    currentIndex: signal(0), sourceDetail: signal({ sources: [] }), currentSourceId: signal("a"), switchingSourceId: signal(""),
    isDesktop: signal(false), sourceStatus: signal({ text: "" }), showRecoveryActions: signal(false), episodeSheetOpen: signal(false),
    surfaceMode: signal("video"), playbackRate: signal(1), registeredMediaPlayer: signal({}),
    watchlist: signal([]), togglingWatchlistUrls: signal([]), nowTitle: signal("首集"), playerStatusState: signal("ready"), playerStatus: signal("已就绪"),
    episodePanelTitle: signal("选集"), PLAYBACK_RATE_PRESETS: [0.75, 1, 1.25, 1.5, 2],
    getCurrentWatchlistCandidate: () => ({}), isWatchlisted: () => false, isWatchlistToggling: () => false, canSeekPlayback: () => bindings.surfaceMode.value === "video",
    mountPlayerKeyboardShortcuts: () => { calls.push("mount-keyboard"); return () => calls.push("dispose-keyboard"); },
    mountEpisodeSelectionReset: () => () => {},
    playPreviousEpisode() {}, playNextEpisode() {}, seekBySeconds: (value) => { calls.push(value); return true; },
    showToast: (value) => calls.push(value), setPlaybackRate: (value) => calls.push(value),
    MascotButton: "mascot", VideoSurface: "video", BottomSheet: "sheet", EpisodeGrid: "episodes", EpisodeControls: "controls", ResumePrompt: "resume",
    ChatCue: "cue", getCompanionNowPlaying: () => "正在播放 · 胖宝陪看中",
    fanTheme: signal("dual"), dutyMascot: signal("pangbao"), quietMode: signal(false), isCompactLandscape: signal(false),
    companionDuty: signal("dual"), companionGlow: signal(""), companionSheetOpen: signal(false),
    openCompanionSheet() { calls.push("open-companion"); }, closeCompanionSheet() {},
    CompanionPanel: "companion-panel",
  };
  const { PlayerView } = await loadClient("components/player/PlayerView.tsx", ["PlayerView"], bindings);
  let tree = PlayerView();
  const button = (label) => node(tree, (entry) => entry.type === "button" && text(entry) === label);
  const companionEntry = button("🎭 陪看 · 应援");
  assert.ok(companionEntry, "移动端在播放信息区提供陪看入口");
  companionEntry.props.onClick();
  assert.ok(calls.includes("open-companion"));
  assert.equal(node(tree, (entry) => entry.props?.id === "companionSheet").props.open, false);
  bindings.quietMode.value = true;
  hooks.reset(); tree = PlayerView();
  assert.equal(button("🎭 陪看 · 应援"), undefined, "纯净模式隐藏移动端陪看入口");
  bindings.quietMode.value = false;
  bindings.isCompactLandscape.value = true;
  hooks.reset(); tree = PlayerView();
  assert.equal(button("🎭 陪看 · 应援"), undefined, "横屏紧凑模式隐藏移动端陪看入口");
  bindings.isCompactLandscape.value = false;
  hooks.reset(); tree = PlayerView();
  assert.equal(button("上一集").props.disabled, true);
  assert.equal(button("下一集").props.disabled, false);
  button("倍速 1×").props.onClick();
  assert.ok(calls.includes(1.25));
  button("跳片头 +90s").props.onClick();
  assert.ok(calls.includes(90));
  assert.ok(calls.includes("已快进 90 秒"));
  let scrollOptions;
  hooks.refs[0].current = { querySelector: () => ({ scrollIntoView: (options) => { scrollOptions = options; } }) };
  const cleanups = hooks.effects.map((fn) => fn());
  assert.equal(scrollOptions.inline, "nearest"); assert.equal(scrollOptions.block, "nearest");
  cleanups.forEach((fn) => fn?.());
  assert.ok(calls.includes("dispose-keyboard"));
  bindings.currentIndex.value = 1; bindings.surfaceMode.value = "iframe";
  hooks.reset(); tree = PlayerView();
  assert.equal(button("上一集").props.disabled, false);
  assert.equal(button("下一集").props.disabled, true);
  assert.equal(button("倍速 1×").props.disabled, true);
  assert.equal(button("跳片头 +90s").props.disabled, true);
});

async function keyboardEnvironment() {
  const window = new Events(), calls = [];
  const document = { fullscreenElement: null };
  class Element {
    constructor(blocked = false) { this.blocked = blocked; }
    closest(selector) { return this.blocked && selector.includes(this.blocked) ? this : null; }
  }
  const player = {
    paused: true, muted: false,
    play() { calls.push("play"); this.paused = false; return Promise.resolve(); },
    pause() { calls.push("pause"); this.paused = true; },
    enterFullscreen() { calls.push("enter"); this.fullscreen = true; return Promise.resolve(); },
    exitFullscreen() { calls.push("exit"); this.fullscreen = false; return Promise.resolve(); },
  };
  const blockers = Object.fromEntries([
    "chatOpen", "librarySheetOpen", "vodSheetOpen", "episodeSheetOpen", "resumePrompt",
    "confirmState", "announcement", "fanPanelOpen", "hasOpenSheet", "companionSheetOpen", "ticketPreview",
  ].map((key) => [key, signal(null)]));
  const fanPrefs = signal({ theme: "dual" });
  const bindings = {
    window, document, Element, ...blockers, route: signal("play"), surfaceMode: signal("video"), registeredMediaPlayer: signal(player),
    seekBySeconds: (value) => calls.push(value), playNextEpisode: () => calls.push("next"), playPreviousEpisode: () => calls.push("previous"),
    quietMode: signal(false), triggerCompanionCall: (mood, options) => calls.push(`call:${mood}:${options.source}`),
    fanPrefs, setFanTheme: (theme) => { calls.push(`theme:${theme}`); fanPrefs.value = { theme }; },
  };
  const { mountPlayerKeyboardShortcuts } = await loadClient("features/playerKeyboard.ts", ["mountPlayerKeyboardShortcuts"], bindings);
  const dispose = mountPlayerKeyboardShortcuts();
  return { ...bindings, blockers, player, calls, dispose, key(key, options = {}) {
    let prevented = false;
    window.fire("keydown", { key, target: new Element(), preventDefault: () => { prevented = true; }, ...options });
    return prevented;
  } };
}

test("Phase 2 全局快捷键映射、iframe 仅可切集、卸载清理且不吞未处理按键", async () => {
  const env = await keyboardEnvironment();
  for (const key of [" ", "k", "ArrowLeft", "ArrowRight", "f", "f"]) assert.equal(env.key(key), true);
  assert.deepEqual(env.calls, ["play", "pause", -10, 10, "enter", "exit"]);
  env.key("m"); assert.equal(env.player.muted, true);
  env.key("m"); assert.equal(env.player.muted, false);
  assert.equal(env.key("x"), false);
  env.surfaceMode.value = "iframe";
  for (const key of [" ", "k", "ArrowLeft", "ArrowRight", "m", "f"]) assert.equal(env.key(key), false);
  assert.equal(env.key("N", { shiftKey: true }), true);
  assert.equal(env.key("P", { shiftKey: true }), true);
  assert.deepEqual(env.calls.slice(-2), ["next", "previous"]);
  env.dispose();
  assert.equal(env.window.count, 0);
  assert.equal(env.key("N", { shiftKey: true }), false);
});

test("Phase 2 全部抽屉/弹窗、输入控件/按钮/Tablist、修饰键与输入法屏蔽快捷键", async () => {
  const env = await keyboardEnvironment();
  for (const blocker of Object.values(env.blockers)) {
    blocker.value = true;
    for (const [key, options] of [[" ", {}], ["N", { shiftKey: true }], ["ArrowRight", {}]]) assert.equal(env.key(key, options), false);
    blocker.value = null;
  }
  for (const target of ["input", "textarea", "select", "button", "[contenteditable]", '[role="tablist"]', '[role="tab"]', '[role="switch"]', '[role="slider"]']) {
    assert.equal(env.key(" ", { target: new env.Element(target) }), false, target);
    assert.equal(env.key("N", { target: new env.Element(target), shiftKey: true }), false, target);
  }
  assert.equal(env.key(" ", { composedPath: () => [new env.Element("button"), new env.Element()] }), false);
  for (const option of ["ctrlKey", "metaKey", "altKey", "isComposing", "defaultPrevented", "repeat"]) {
    assert.equal(env.key("k", { [option]: true }), false, option);
  }
  assert.deepEqual(env.calls, []);
  env.route.value = "search";
  assert.equal(env.key("N", { shiftKey: true }), false);
  env.dispose();
});

test("Phase 2 审计回归：倍速同步重入不回弹、优先使用 detail 数值且返回搜索页重置 playbackPhase", async () => {
  const env = await loadPlayer();
  await env.playEpisode(0, true, { resume: false });
  await flush();

  let currentPlayerRate = 1;
  Object.defineProperty(env.player, "playbackRate", {
    get() { return currentPlayerRate; },
    set(value) {
      currentPlayerRate = value;
      // 模拟 player.playbackRate 赋值瞬间同步触发 rate-change，此时 media.playbackRate 仍为 1。
      env.handleMediaRateChange();
    },
  });

  env.setPlaybackRate(1.5);
  assert.equal(env.playbackRate.value, 1.5);
  assert.equal(env.media.playbackRate, 1.5);
  assert.equal(env.storage.getItem("etp-playback-rate-v1"), "1.5");

  // 即使 provider.video.playbackRate 尚未同步，优先采用 CustomEvent detail 中的有效倍速。
  env.media.playbackRate = 1.5;
  env.handleMediaRateChange({ detail: 1.75 });
  assert.equal(env.playbackRate.value, 1.75);
  assert.equal(env.storage.getItem("etp-playback-rate-v1"), "1.75");

  env.playbackPhase.value = "playing";
  env.openSearchPage();
  assert.equal(env.playbackPhase.value, "idle");
  assert.equal(env.route.value, "search");
});
