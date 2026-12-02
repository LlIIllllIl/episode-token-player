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
  const executable = code
    .replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/\bexport (?=(?:async )?(?:function|const|class))/g, "");
  const context = vm.createContext({ signal, effect, computed, batch, console, URL, URLSearchParams, AbortController, ...bindings });
  vm.runInContext(`${executable}\nglobalThis.result = { ${names.join(", ")} };`, context, { filename: file });
  return context.result;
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
      useLayoutEffect: (fn) => { effects.push(fn); },
      useMemo: (fn, deps) => {
        const index = memoIndex++;
        if (!memos[index] || deps.some((dep, pos) => dep !== memos[index].deps[pos])) memos[index] = { deps, value: fn() };
        return memos[index].value;
      },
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

test("Phase 3 陪看语料与 HeroStage 展示核心主题且无时段问候语", async () => {
  const companion = await loadClient("features/companion.ts", ["MASCOT_QUICK_PROMPTS", "MASCOT_BUBBLE_LINES"]);
  assert.ok(companion.MASCOT_QUICK_PROMPTS.sulong.length >= 3);
  assert.ok(companion.MASCOT_QUICK_PROMPTS.pangbao.length >= 3);

  const hooks = componentHooks();
  const { HeroStage } = await loadClient("components/layout/HeroStage.tsx", ["HeroStage"], {
    ...hooks.bindings,
    MascotButton: "mascot",
    ChatCue: "cue",
    TheaterBanner: "theater",
  });
  const loginTree = HeroStage();
  assert.match(text(loginTree), /發發的放映室/);
  assert.match(text(loginTree), /SANCTUARY/);
  assert.equal(node(loginTree, (entry) => entry.props?.class === "hero-greeting"), undefined);

  const searchTree = HeroStage({ title: "忙忙碌碌寻宝藏" });
  assert.match(text(searchTree), /忙忙碌碌寻宝藏/);
});

test("Phase 3 吉祥物气泡保留汪老师与胖宝核心文案并循环展示", async () => {
  const hooks = componentHooks();
  const seen = [];
  const window = {
    requestAnimationFrame: (fn) => { fn(); return 1; },
    setTimeout: () => 1,
    clearTimeout() {},
  };
  const { MascotButton } = await loadClient("components/layout/MascotButton.tsx", ["MascotButton"], {
    ...hooks.bindings,
    window,
    aiChatEnabled: signal(false),
    token: signal(""),
    openChat() {},
    playFanSound() {},
    anniversaryLine: () => "",
    isMascotAnniversary: () => false,
    markEggFound() {},
    emitFanBurst() {},
    setActiveChatCue() {},
  });

  for (let i = 0; i < 4; i += 1) {
    hooks.reset();
    const tree = MascotButton({ mascot: "sulong" });
    node(tree, (entry) => entry.type === "button").props.onClick();
    seen.push(hooks.states[0]);
  }
  assert.ok(seen.includes("汪老师陪你看"));
  assert.ok(seen.includes("十万伏特充电中"));

  const hooksPangbao = componentHooks();
  const { MascotButton: PangbaoButton } = await loadClient("components/layout/MascotButton.tsx", ["MascotButton"], {
    ...hooksPangbao.bindings,
    window,
    aiChatEnabled: signal(false),
    token: signal(""),
    openChat() {},
    playFanSound() {},
    anniversaryLine: () => "",
    isMascotAnniversary: () => false,
    markEggFound() {},
    emitFanBurst() {},
    setActiveChatCue() {},
  });
  const seenPangbao = [];
  for (let i = 0; i < 4; i += 1) {
    hooksPangbao.reset();
    const tree = PangbaoButton({ mascot: "pangbao" });
    node(tree, (entry) => entry.type === "button").props.onClick();
    seenPangbao.push(hooksPangbao.states[0]);
  }
  assert.ok(seenPangbao.includes("胖宝陪你看"));
  assert.ok(seenPangbao.includes("黎明前再看一集"));
});

test("Phase 3 聊天空态快捷提问、一键切换角色（繁忙禁用）与关闭聚焦恢复", async () => {
  const companion = await loadClient("features/companion.ts", ["MASCOT_QUICK_PROMPTS"]);
  const chatStore = await loadClient("stores/chat.ts", [
    "chatOpen", "activePersona", "switchChatPersona", "chatBusy", "chatStatus", "PERSONAS",
  ], {
    readChatHistories: () => ({ sulong: [], pangbao: [] }),
    persistChatHistories() {},
    createSpeechController: () => ({ isSupported: () => false, stop() {}, isSpeaking: () => false }),
  });
  chatStore.chatOpen.value = true;
  chatStore.activePersona.value = "sulong";
  chatStore.chatBusy.value = true;
  chatStore.switchChatPersona("pangbao");
  assert.equal(chatStore.activePersona.value, "sulong", "生成中不能切换角色");
  chatStore.chatBusy.value = false;
  chatStore.switchChatPersona("pangbao");
  assert.equal(chatStore.activePersona.value, "pangbao");

  const hooks = componentHooks();
  const sent = [];
  const window = Object.assign(new Events(), { requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  class HTMLElement {
    isConnected = true;
    focus() { document.activeElement = this; }
  }
  const previousButton = new HTMLElement();
  const document = { activeElement: previousButton, body: { style: { overflow: "" } } };
  const activePersona = signal("sulong");
  const chatBusy = signal(false);

  const { MascotChatSheet } = await loadClient("components/chat/MascotChatSheet.tsx", ["MascotChatSheet"], {
    ...hooks.bindings,
    window,
    document,
    HTMLElement,
    MASCOT_QUICK_PROMPTS: companion.MASCOT_QUICK_PROMPTS,
    chatOpen: signal(true),
    activePersona,
    activeChatMode: signal("single"),
    chatWatchContext: signal(null),
    DUAL_PERSONA: { name: "双宝", title: "双宝同屏陪你看", greeting: "", placeholder: "" },
    PERSONAS: chatStore.PERSONAS,
    chatHistories: signal({ sulong: [], pangbao: [], dual: [] }),
    chatBusy,
    chatPageBusy: signal(false),
    chatStatus: signal({ text: "", tone: "" }),
    pendingImages: signal([]),
    speakingMessageId: signal(""),
    speechSupported: signal(false),
    MAX_USER_IMAGES: 4,
    closeChat() {},
    stopChatGeneration() {},
    switchChatPersona: (next) => { activePersona.value = next; },
    switchChatMode() {},
    dismissChatWatchContext() {},
    toggleSpeakMessage() {},
    toggleSpeakSegment() {},
    sendChatMessage: (msg) => sent.push(msg),
    clearChatConversation() {},
  });

  const tree = MascotChatSheet();
  assert.equal(node(tree, (entry) => entry.props?.class?.includes("mascot-chat-persona-switch")).props.children, "换胖宝");
  const chips = nodes(tree, (entry) => entry.props?.class === "mascot-chat-prompt-chip");
  assert.equal(chips.length, 3);
  chips[0].props.onClick();
  assert.equal(sent[0], companion.MASCOT_QUICK_PROMPTS.sulong[0]);

  node(tree, (entry) => entry.props?.class?.includes("mascot-chat-persona-switch")).props.onClick();
  assert.equal(activePersona.value, "pangbao");

  const cleanup = hooks.effects[0]();
  document.activeElement = null;
  cleanup();
  assert.equal(document.activeElement, previousButton);
});

test("Phase 3 AutoplayCountdown 保留胖宝陪看连播提示", async () => {
  const hooks = componentHooks();
  const { AutoplayCountdown } = await loadClient("components/player/AutoplayCountdown.tsx", ["AutoplayCountdown"], {
    ...hooks.bindings,
    autoplayCountdown: signal({ nextIndex: 1, nextTitle: "第 2 集", duration: 5, sessionSerial: 1 }),
    cancelAutoplayCountdown() {},
    confirmAutoplayNext() {},
    getCompanionNextEpisode: () => "胖宝帮你切下一集",
    fanTheme: signal("dual"),
    dutyMascot: signal("pangbao"),
    companionDuty: signal("pangbao"),
  });
  const tree = AutoplayCountdown();
  assert.match(text(tree), /胖宝帮你切下一集/);
  assert.match(text(tree), /5 秒后播放：第 2 集/);
});

test("Phase 3 BottomSheet 支持快速轻扫关闭（慢滑短距回弹）与 Tab 焦点环", async () => {
  const hooks = componentHooks();
  const window = Object.assign(new Events(), { requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {} });
  class HTMLElement {
    isConnected = true;
    focus() { document.activeElement = this; }
  }
  const previous = new HTMLElement();
  const closeBtn = new HTMLElement();
  const confirmBtn = new HTMLElement();
  const document = { activeElement: previous, body: { style: { overflow: "" } } };
  let closed = 0;

  let currentNow = 1000;
  const { BottomSheet } = await loadClient("components/primitives/BottomSheet.tsx", ["BottomSheet"], {
    ...hooks.bindings,
    window,
    document,
    HTMLElement,
    Date: { now: () => currentNow },
    onClose() { closed++; },
  });

  const tree = BottomSheet({ open: true, title: "选集", onClose: () => { closed++; }, children: "body" });
  hooks.refs[1].current = closeBtn; // closeButtonRef（refs[0] 为模块级浮层栈用的 sheetIdRef）
  hooks.refs[6].current = {
    querySelectorAll: () => [closeBtn, confirmBtn],
    contains: (el) => el === closeBtn || el === confirmBtn,
  }; // panelRef

  const cleanup = hooks.effects[0]();
  assert.equal(document.activeElement, closeBtn);
  window.fire("keydown", { key: "Tab", shiftKey: true, preventDefault() {} });
  assert.equal(document.activeElement, confirmBtn);
  window.fire("keydown", { key: "Tab", shiftKey: false, preventDefault() {} });
  assert.equal(document.activeElement, closeBtn);

  const handle = node(tree, (entry) => entry.props?.class === "sheet-handle-area");
  // 短距慢滑：50px / 500ms => velocity = 0.1 <= 0.45，不关闭
  currentNow = 1000;
  handle.props.onPointerDown({ button: 0, pointerType: "touch", clientY: 100, currentTarget: {} });
  currentNow = 1500;
  handle.props.onPointerMove({ clientY: 150 });
  handle.props.onPointerUp();
  assert.equal(closed, 0);

  // 短距快扫：45px / 50ms => velocity = 0.9 > 0.45，关闭
  currentNow = 2000;
  handle.props.onPointerDown({ button: 0, pointerType: "touch", clientY: 100, currentTarget: {} });
  currentNow = 2050;
  handle.props.onPointerMove({ clientY: 145 });
  handle.props.onPointerUp();
  assert.equal(closed, 1);

  cleanup();
  assert.equal(document.activeElement, previous);
});

test("Phase 3 定位当前清空筛选并触发虚拟列表滚动；快捷键提示仅桌面展示", async () => {
  const store = await loadClient("stores/episodeSelection.ts", [
    "episodeFilter", "episodeRevealTick", "requestLocateCurrentEpisode", "setEpisodeFilter",
    "episodeSortOrder", "toggleEpisodeSort", "clearEpisodeFilter",
  ], { currentSourceId: signal("a"), dramaName: signal("剧"), sourceDetail: signal({ detailUrl: "u" }) });

  store.setEpisodeFilter("15");
  const prevTick = store.episodeRevealTick.value;
  store.requestLocateCurrentEpisode();
  assert.equal(store.episodeFilter.value, "");
  assert.equal(store.episodeRevealTick.value, prevTick + 1);

  const hooks = componentHooks();
  const episodes = signal(Array(15).fill({}));
  let located = 0;
  const { EpisodeControls } = await loadClient("components/player/EpisodeControls.tsx", ["EpisodeControls"], {
    ...hooks.bindings, ...store, episodes,
  });
  let tree = EpisodeControls({ onLocateCurrent: () => { located++; } });
  const locateBtn = node(tree, (entry) => entry.props?.class?.includes("episode-locate-current"));
  assert.ok(locateBtn);
  locateBtn.props.onClick();
  assert.equal(located, 1);
  episodes.value = Array(12).fill({});
  tree = EpisodeControls({ onLocateCurrent: () => { located++; } });
  assert.equal(node(tree, (entry) => entry.props?.class?.includes("episode-locate-current")), undefined);

  const pHooks = componentHooks();
  const isDesktop = signal(true);
  const quietMode = signal(false);
  const { PlayerView } = await loadClient("components/player/PlayerView.tsx", ["PlayerView"], {
    ...pHooks.bindings,
    dramaName: signal("剧"), episodes: signal([{ number: 1, title: "一" }]), currentIndex: signal(0),
    sourceDetail: signal({ sources: [] }), currentSourceId: signal("a"), switchingSourceId: signal(""),
    isDesktop, sourceStatus: signal({ text: "" }), showRecoveryActions: signal(false), episodeSheetOpen: signal(false),
    surfaceMode: signal("video"), playbackRate: signal(1), registeredMediaPlayer: signal({}),
    watchlist: signal([]), togglingWatchlistUrls: signal([]), nowTitle: signal("一"), playerStatusState: signal("ready"),
    playerStatus: signal("就绪"), episodePanelTitle: signal("选集"), PLAYBACK_RATE_PRESETS: [0.75, 1, 1.25, 1.5, 2],
    getCurrentWatchlistCandidate: () => ({}), isWatchlisted: () => false, isWatchlistToggling: () => false,
    canSeekPlayback: () => true, mountPlayerKeyboardShortcuts: () => () => {}, mountEpisodeSelectionReset: () => () => {},
    requestLocateCurrentEpisode() {}, playPreviousEpisode() {}, playNextEpisode() {}, seekBySeconds: () => true,
    showToast() {}, setPlaybackRate() {}, MascotButton: "mascot", VideoSurface: "video",
    BottomSheet: "sheet", EpisodeGrid: "episodes", EpisodeControls: "controls", ResumePrompt: "resume",
    ChatCue: "cue", getCompanionNowPlaying: () => "正在播放 · 胖宝陪看中",
    fanTheme: signal("dual"), dutyMascot: signal("pangbao"), quietMode,
    isCompactLandscape: signal(false), companionDuty: signal("pangbao"), companionGlow: signal(""),
    companionSheetOpen: signal(false), openCompanionSheet() {}, closeCompanionSheet() {},
    CompanionPanel: "companion-panel",
  });

  let pTree = PlayerView();
  const playlistTabs = nodes(pTree, (entry) => entry.props?.role === "tab" && entry.props?.class?.includes("playlist-tab"));
  assert.deepEqual(playlistTabs.map((tab) => text(tab)), ["选集 (1)", "🎭 陪看席"]);
  assert.equal(playlistTabs[0].props["aria-selected"], true, "桌面默认停留在选集");
  playlistTabs[1].props.onClick();
  pHooks.reset();
  pTree = PlayerView();
  assert.equal(node(pTree, (entry) => entry.props?.class === "playlist-companion").props.children.type, "companion-panel");
  node(pTree, (entry) => text(entry) === "✨ 应援 / 记高能").props.onClick();
  pHooks.reset();
  pTree = PlayerView();
  assert.equal(nodes(pTree, (entry) => entry.props?.class?.includes("playlist-tab") && entry.props["aria-selected"])[0].props.children, "🎭 陪看席");
  const hintToggle = node(pTree, (entry) => entry.props?.class?.includes("keyboard-hints-toggle"));
  assert.ok(hintToggle);
  assert.equal(node(pTree, (entry) => entry.props?.class === "keyboard-hints-panel"), undefined);
  hintToggle.props.onClick();
  pHooks.reset();
  pTree = PlayerView();
  assert.match(text(node(pTree, (entry) => entry.props?.class === "keyboard-hints-panel")), /Shift\+N/);

  quietMode.value = true;
  pHooks.reset();
  pTree = PlayerView();
  const quietTabs = nodes(pTree, (entry) => entry.props?.role === "tab" && entry.props?.class?.includes("playlist-tab"));
  assert.deepEqual(quietTabs.map((tab) => text(tab)), ["选集 (1)"], "纯净模式隐藏桌面陪看 Tab");
  assert.equal(quietTabs[0].props["aria-selected"], true, "关闭陪看席后回到选集 Tab");
  assert.equal(node(pTree, (entry) => entry.props?.class === "playlist-companion"), undefined);
  assert.equal(node(pTree, (entry) => entry.props?.class === "companion-desktop-trigger"), undefined, "纯净模式隐藏桌面陪看 CTA");
  pHooks.effects.forEach((effectFn) => effectFn());
  pHooks.reset();
  pTree = PlayerView();
  assert.equal(nodes(pTree, (entry) => entry.props?.class?.includes("playlist-tab") && entry.props["aria-selected"])[0].props.children, "选集 (1)", "效果执行后状态复位到选集");
  quietMode.value = false;
  pHooks.reset();
  pTree = PlayerView();

  isDesktop.value = false;
  pHooks.reset();
  pTree = PlayerView();
  assert.equal(node(pTree, (entry) => entry.props?.class?.includes("keyboard-hints-toggle")), undefined);
  assert.equal(node(pTree, (entry) => entry.props?.class?.includes("playlist-tab")), undefined);
  assert.equal(node(pTree, (entry) => entry.props?.class === "companion-desktop-trigger"), undefined);
  assert.ok(node(pTree, (entry) => text(entry) === "🎭 陪看 · 应援"));
  assert.equal(node(pTree, (entry) => entry.props?.id === "companionSheet").props.open, false);
});

test("Phase 3 App 监听网络通断提示并在卸载时清理监听", async () => {
  const hooks = componentHooks();
  const window = new Events();
  const document = Object.assign(new Events(), { visibilityState: "visible" });
  const toasts = [];
  const { App } = await loadClient("App.tsx", ["App"], {
    ...hooks.bindings,
    window,
    document,
    token: signal(""),
    authStatus: signal("guest"),
    route: signal("search"),
    boot() {},
    bindViewportListeners: () => () => {},
    mountPlayerDocumentTitle: () => () => {},
    cancelPlaybackTasks() {},
    routeToCurrentHash() {},
    savePlaybackProgress() {},
    showToast: (msg, tone) => toasts.push([msg, tone]),
    AmbientCanvas: "canvas",
    TopBar: "topbar",
    HeroStage: "hero",
    LoginView: "login",
    SearchView: "search",
    PlayerView: "player",
    LibrarySheet: "lib",
    VodSourceSheet: "vod",
    MascotChatSheet: "chat",
    UpdateAnnouncementModal: "announce",
    ConfirmSheet: "confirm",
    ToastHost: "toast",
    TicketPunchToast: "ticket",
    scheduleMidnightTip() {},
    ErrorBoundary: "eb",
  });

  App();
  const cleanup = hooks.effects[1]();
  window.fire("offline");
  window.fire("online");
  assert.deepEqual(toasts, [
    ["网络已断开，恢复后可继续观看", "warn"],
    ["网络已恢复", "ok"],
  ]);
  cleanup();
  assert.equal(window.count, 0);
  assert.equal(document.count, 0);
});
