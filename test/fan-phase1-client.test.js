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

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    dump: () => Object.fromEntries(values),
  };
}

function themeDocument() {
  const attributes = new Map();
  const classes = new Map();
  const events = [];
  const meta = { content: "#fff7f9", setAttribute(name, value) { if (name === "content") this.content = value; } };
  return {
    meta,
    attributes,
    classes,
    events,
    documentElement: {
      setAttribute: (name, value) => attributes.set(name, value),
      removeAttribute: (name) => attributes.delete(name),
    },
    body: {
      classList: {
        toggle(name, on) {
          if (on) classes.set(name, true);
          else classes.delete(name);
        },
      },
    },
    querySelector: (selector) => selector === 'meta[name="theme-color"]' ? meta : null,
    dispatchEvent(event) {
      events.push(event);
      return true;
    },
  };
}

function componentHooks() {
  const refs = [];
  const effects = [];
  const states = [];
  let refIndex = 0;
  let stateIndex = 0;
  const jsx = (type, props) => ({ type, props });
  return {
    refs,
    effects,
    states,
    reset() {
      refIndex = 0;
      stateIndex = 0;
      effects.length = 0;
    },
    bindings: {
      _jsx: jsx,
      _jsxs: jsx,
      _Fragment: "fragment",
      useId: () => "test-id",
      useRef: (initial) => (refs[refIndex++] ||= { current: initial }),
      useEffect: (fn) => effects.push(fn),
      useState: (initial) => {
        const index = stateIndex++;
        if (!(index in states)) {
          states[index] = typeof initial === "function" ? initial() : initial;
        }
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
const text = (tree) => typeof tree === "string" || typeof tree === "number"
  ? String(tree)
  : tree && typeof tree === "object"
    ? [tree.props?.children].flat(Infinity).map(text).join("")
    : "";

async function loadFan({ storage = memoryStorage(), document = themeDocument(), toasts = [], timers = [] } = {}) {
  class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  const window = {
    setTimeout(fn) { timers.push(fn); return timers.length; },
  };
  const fan = await loadClient("stores/fan.ts", [
    "FAN_PREFS_KEY", "FAN_STATS_KEY", "FAN_FORTUNES", "FAN_THEME_META",
    "fanPrefs", "fanStats", "fanTheme", "quietMode", "soundEnabled", "fanNickname", "dutyMascot",
    "setFanTheme", "setQuietMode", "setLightStrip", "setSoundEnabled", "setFanNickname",
    "recordFeed", "markEggFound", "hasEgg", "markTheaterSeen", "localDateKey",
    "readTodayFortune", "drawDailyFortune", "triggerTicketPunch", "dismissTicketPunch",
    "ticketPunch", "scheduleMidnightTip", "isMascotAnniversary", "anniversaryLine",
    "activeChatCue", "setActiveChatCue", "clearActiveChatCue", "fanPanelOpen",
    "emitFanBurst", "triggerSearchEasterEgg",
  ], {
    localStorage: storage,
    document,
    window,
    CustomEvent,
    showToast: (message, tone, options) => toasts.push({ message, tone, options }),
  });
  return { ...fan, storage, document, toasts, timers, window };
}

test("Phase 1 粉丝偏好字段白名单、昵称限长与隐私模式内存兜底", async () => {
  const storage = memoryStorage({
    "etp:fan-prefs:v1": JSON.stringify({
      theme: "olive", quietMode: "yes", lightStrip: 1, soundEnabled: false, nickname: "发".repeat(30),
    }),
  });
  const fan = await loadFan({ storage });
  assert.equal(fan.fanPrefs.value.theme, "dual");
  assert.equal(fan.fanPrefs.value.quietMode, false);
  assert.equal(fan.fanPrefs.value.lightStrip, false);
  assert.equal(fan.fanPrefs.value.soundEnabled, false);
  assert.equal(fan.fanPrefs.value.nickname.length, 16);

  fan.setFanNickname("發發的放映室");
  assert.equal(JSON.parse(storage.getItem(fan.FAN_PREFS_KEY)).nickname, "發發的放映室");
  fan.setFanNickname("长".repeat(20));
  assert.equal(fan.fanPrefs.value.nickname.length, 16);
  assert.equal(fan.fanNickname.value.length, 16);

  const denied = await loadFan({
    storage: { getItem() { throw Error("denied"); }, setItem() { throw Error("quota"); }, removeItem() { throw Error("denied"); } },
  });
  assert.doesNotThrow(() => denied.setFanTheme("midnight"));
  assert.equal(denied.fanTheme.value, "midnight");
  assert.equal(denied.fanPrefs.value.quietMode, false);
});

test("Phase 1 主题切换同步 data-theme、iOS theme-color 与灯带/深夜 body 类", async () => {
  const fan = await loadFan();
  fan.setFanTheme("midnight");
  assert.equal(fan.document.attributes.get("data-theme"), "midnight");
  assert.equal(fan.document.meta.content, "#150f1d");
  assert.equal(fan.document.classes.get("fan-midnight"), true);
  assert.equal(
    fan.dutyMascot.value,
    new Date().getDate() % 2 === 0 ? "sulong" : "pangbao",
    "双担/深夜主题按本地日期奇偶轮换值班立绘",
  );

  fan.setFanTheme("pangbao");
  assert.equal(fan.document.attributes.get("data-theme"), "pangbao");
  assert.equal(fan.document.meta.content, "#faf6ff");
  assert.equal(fan.document.classes.get("fan-midnight"), undefined);
  assert.equal(fan.dutyMascot.value, "pangbao");

  fan.setFanTheme("sulong");
  assert.equal(fan.dutyMascot.value, "sulong");
  fan.setLightStrip(true);
  assert.equal(fan.document.classes.get("fan-light-strip"), true);
  fan.setQuietMode(true);
  assert.equal(fan.document.classes.get("fan-quiet"), true);

  fan.setFanTheme("dual");
  assert.equal(fan.document.attributes.get("data-theme"), undefined);
  assert.equal(fan.document.meta.content, "#fff7f9");
});

test("Phase 1 投喂计数、错喂彩蛋去重与统计坏数据降级", async () => {
  const fan = await loadFan({
    storage: memoryStorage({ "etp:fan-stats:v1": JSON.stringify({ feedSulong: -3, feedPangbao: "x", eggsFound: [1, "a", "a"] }) }),
  });
  assert.equal(fan.fanStats.value.feedSulong, 0);
  assert.equal(fan.fanStats.value.feedPangbao, 0);
  assert.deepEqual(Array.from(fan.fanStats.value.eggsFound), ["a"]);

  assert.equal(fan.recordFeed("sulong", "leaf"), true);
  assert.equal(fan.fanStats.value.feedSulong, 1);
  assert.equal(fan.recordFeed("sulong", "coffee"), false);
  assert.equal(fan.fanStats.value.wrongFeedSulong, true);
  assert.equal(fan.hasEgg("wrong-feed-sulong"), true);
  fan.markEggFound("wrong-feed-sulong");
  assert.equal(fan.fanStats.value.eggsFound.filter((id) => id === "wrong-feed-sulong").length, 1);
  assert.equal(fan.recordFeed("pangbao", "coffee"), true);
  assert.equal(fan.fanStats.value.feedPangbao, 1);
  fan.markTheaterSeen("leaf-miracle");
  fan.markTheaterSeen("leaf-miracle");
  assert.equal(fan.fanStats.value.theaterSeenIds.length, 1);
});

test("Phase 1 每日签按本地日期每天只撕一次，纪念日与检票副券可静默跳过", async () => {
  const fan = await loadFan();
  assert.equal(fan.FAN_FORTUNES.length, 16);
  const date = new Date(2026, 11, 2, 9, 30);
  assert.equal(fan.readTodayFortune(date), null);
  const first = fan.drawDailyFortune(date);
  assert.ok(first.id);
  assert.equal(fan.fanStats.value.dailyFortune.date, "2026-12-02");
  const second = fan.drawDailyFortune(new Date(2026, 11, 2, 23, 59));
  assert.equal(second.id, first.id);
  assert.equal(fan.readTodayFortune(date).id, first.id);
  assert.equal(fan.localDateKey(new Date(2026, 0, 7)), "2026-01-07");

  assert.equal(fan.isMascotAnniversary("sulong", new Date(2026, 8, 17)), true);
  assert.equal(fan.isMascotAnniversary("pangbao", new Date(2026, 2, 27)), true);
  assert.equal(fan.isMascotAnniversary("pangbao", new Date(2026, 8, 17)), false);
  assert.match(fan.anniversaryLine("sulong"), /0917/);

  fan.setFanNickname("小发");
  const punch = fan.triggerTicketPunch(new Date(2026, 11, 2));
  assert.equal(punch.nickname, "小发");
  assert.match(punch.seat, /0917|0327|1排1座|27座|17座/);
  assert.equal(fan.ticketPunch.value.seat, punch.seat);
  fan.dismissTicketPunch();
  assert.equal(fan.ticketPunch.value, null);

  fan.setQuietMode(true);
  assert.equal(fan.triggerTicketPunch(new Date(2026, 11, 2)), null);
});

test("Phase 1 深夜护眼提示每个自然日只弹一次且可一键切深夜主题", async () => {
  const fan = await loadFan();
  const early = new Date(2026, 11, 2, 1, 0);
  assert.equal(fan.scheduleMidnightTip(early), true);
  assert.equal(fan.scheduleMidnightTip(early), false);
  assert.equal(fan.timers.length, 1);
  fan.timers[0]();
  assert.equal(fan.toasts.length, 1);
  assert.match(fan.toasts[0].message, /深夜放映室/);
  assert.equal(fan.toasts[0].options.actionLabel, "切换");
  fan.toasts[0].options.onAction();
  assert.equal(fan.fanTheme.value, "midnight");

  const nextDay = await loadFan();
  assert.equal(nextDay.scheduleMidnightTip(new Date(2026, 11, 3, 4, 0)), false);
  assert.equal(nextDay.scheduleMidnightTip(new Date(2026, 11, 3, 3, 59)), true);
});

test("Phase 1 舞台相声内置 24 组并优先抽取未看过的剧本", async () => {
  const theater = await loadClient("features/fanTheater.ts", ["THEATER_SCRIPTS", "pickTheaterScript"]);
  assert.equal(theater.THEATER_SCRIPTS.length, 24);
  const ids = new Set(theater.THEATER_SCRIPTS.map((script) => script.id));
  assert.equal(ids.size, 24);
  for (const script of theater.THEATER_SCRIPTS) {
    assert.ok(script.sulong.length > 0 && script.pangbao.length > 0);
  }
  const first = theater.pickTheaterScript([], () => 0);
  assert.equal(first.id, theater.THEATER_SCRIPTS[0].id);
  const unseen = theater.pickTheaterScript([theater.THEATER_SCRIPTS[0].id], () => 0);
  assert.notEqual(unseen.id, theater.THEATER_SCRIPTS[0].id);
  const excluded = theater.pickTheaterScript([], first.id);
  assert.notEqual(excluded.id, first.id, "换一段必须排除当前段子");
  const allSeen = theater.pickTheaterScript(theater.THEATER_SCRIPTS.map((script) => script.id), () => 0.99);
  assert.ok(ids.has(allSeen.id));
});

function fakeAudioContext(calls) {
  class FakeContext {
    constructor() {
      calls.created += 1;
      this.currentTime = 0;
      this.sampleRate = 44100;
      this.destination = {};
    }
    resume() { calls.resumed += 1; return Promise.resolve(); }
    createOscillator() {
      calls.oscillators += 1;
      return {
        type: "sine",
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}, start() { calls.started += 1; }, stop() {},
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      };
    }
    createBuffer(channels, length) {
      return { getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      return { buffer: null, connect() {}, start() {}, stop() {} };
    }
    createBiquadFilter() {
      return { type: "bandpass", frequency: { value: 0 }, Q: { value: 0 }, connect() {} };
    }
  }
  return FakeContext;
}

test("Phase 1 Web Audio 微音效默认关闭、播放中强制静音且无 AudioContext 安全降级", async () => {
  const fanPrefs = signal({ theme: "dual", quietMode: false, lightStrip: false, soundEnabled: false, nickname: "" });
  const playbackPhase = signal("idle");
  const calls = { created: 0, resumed: 0, oscillators: 0, started: 0 };
  const AudioContext = fakeAudioContext(calls);
  const sound = await loadClient("features/fanSound.ts", ["playFanSound", "resetFanAudioContextForTests"], {
    fanPrefs,
    playbackPhase,
    window: { AudioContext },
  });

  assert.equal(await sound.playFanSound("ticket_tear"), false);
  assert.equal(calls.created, 0, "默认关闭不应创建 AudioContext");

  fanPrefs.value = { ...fanPrefs.value, soundEnabled: true };
  playbackPhase.value = "playing";
  assert.equal(await sound.playFanSound("ticket_tear"), false);
  assert.equal(calls.created, 0, "播放中不应创建或发声");

  playbackPhase.value = "idle";
  assert.equal(await sound.playFanSound("ticket_tear"), true);
  assert.equal(calls.created, 1);
  assert.equal(calls.resumed, 1);
  assert.ok(calls.oscillators > 0);

  fanPrefs.value = { ...fanPrefs.value, quietMode: true };
  assert.equal(await sound.playFanSound("cheer_pop"), false);

  sound.resetFanAudioContextForTests();
  const noAudio = await loadClient("features/fanSound.ts", ["playFanSound"], {
    fanPrefs: signal({ theme: "dual", quietMode: false, lightStrip: false, soundEnabled: true, nickname: "" }),
    playbackPhase: signal("idle"),
    window: {},
  });
  assert.equal(await noAudio.playFanSound("stamp_thud"), false);
});

test("Phase 1 TopBar 游客态可打开灯控台，移动端走 BottomSheet、桌面走浮窗", async () => {
  const hooks = componentHooks();
  const fanPanelOpen = signal(false);
  const isMobile = signal(true);
  const { TopBar } = await loadClient("components/layout/TopBar.tsx", ["TopBar"], {
    ...hooks.bindings,
    authStatus: signal("guest"),
    logout() {},
    openSearchPage() {},
    route: signal("search"),
    isMobile,
    fanPanelOpen,
    BottomSheet: "sheet",
    FanControlPanel: "panel",
    FanControlPopover: "popover",
  });

  let tree = TopBar();
  const brand = node(tree, (entry) => entry.props?.class === "toolbar-brand");
  assert.ok(brand);
  assert.equal(text(brand), "ROMANOVA × SANCTUARY▾");
  assert.equal(node(tree, (entry) => entry.props?.class?.includes("toolbar-logout")), undefined);
  brand.props.onClick();
  assert.equal(fanPanelOpen.value, true);
  hooks.reset();
  tree = TopBar();
  const sheet = node(tree, (entry) => entry.type === "sheet");
  assert.equal(sheet.props.open, true);
  assert.equal(sheet.props.title, "应援灯控台");
  assert.equal(sheet.props.accent, "purple");

  isMobile.value = false;
  hooks.reset();
  tree = TopBar();
  assert.ok(node(tree, (entry) => entry.type === "popover"));
  assert.equal(node(tree, (entry) => entry.type === "sheet"), undefined);
});

test("Phase 1 灯控面板游客可切 4 套主题、3 个开关与本机昵称输入", async () => {
  const hooks = componentHooks();
  const prefs = signal({ theme: "dual", quietMode: false, lightStrip: false, soundEnabled: false, nickname: "" });
  const changes = [];
  const { FanControlPanel } = await loadClient("components/layout/FanControlPanel.tsx", ["FanControlPanel"], {
    ...hooks.bindings,
    authStatus: signal("guest"),
    token: signal(""),
    aiChatEnabled: signal(false),
    fanPrefs: prefs,
    dutyMascot: signal("sulong"),
    FAN_THEME_META: {
      dual: { label: "粉紫双担", hint: "暖纸手账" },
      sulong: { label: "十万伏特·粉金", hint: "粉金应援" },
      pangbao: { label: "圣所·星海紫", hint: "星海紫" },
      midnight: { label: "深夜放映室", hint: "护眼夜底" },
    },
    FAN_THEME_ORDER: ["dual", "sulong", "pangbao", "midnight"],
    setFanTheme: (theme) => { changes.push(["theme", theme]); prefs.value = { ...prefs.value, theme }; },
    setQuietMode: (value) => { changes.push(["quiet", value]); prefs.value = { ...prefs.value, quietMode: value }; },
    setLightStrip: (value) => { changes.push(["strip", value]); prefs.value = { ...prefs.value, lightStrip: value }; },
    setSoundEnabled: (value) => { changes.push(["sound", value]); prefs.value = { ...prefs.value, soundEnabled: value }; },
    setFanNickname: (value) => { changes.push(["nick", value]); prefs.value = { ...prefs.value, nickname: value }; },
    fanPanelOpen: signal(false),
    markEggFound() {},
    emitFanBurst() {},
    playFanSound() {},
    showToast() {},
    openChat() {},
  });

  let tree = FanControlPanel({ variant: "sheet" });
  const options = nodes(tree, (entry) => entry.props?.["data-theme-option"]);
  assert.equal(options.length, 4);
  assert.match(text(tree), /粉紫双担/);
  assert.match(text(tree), /深夜放映室/);
  assert.match(text(tree), /游客也能先开深夜模式护眼/);
  assert.equal(node(tree, (entry) => entry.props?.class === "fan-panel-chat"), undefined);
  options[3].props.onClick();
  assert.deepEqual(changes[0], ["theme", "midnight"]);

  hooks.reset();
  tree = FanControlPanel({ variant: "sheet" });
  const switches = nodes(tree, (entry) => entry.props?.role === "switch");
  assert.equal(switches.length, 3);
  switches[0].props.onClick();
  assert.deepEqual(changes.at(-1), ["quiet", true]);

  hooks.reset();
  tree = FanControlPanel({ variant: "sheet" });
  const input = node(tree, (entry) => entry.type === "input");
  assert.equal(input.props.maxLength, 16);
  assert.equal(input.props.placeholder, "發發");
  input.props.onInput({ currentTarget: { value: "小发" } });
  assert.deepEqual(changes.at(-1), ["nick", "小发"]);
});

test("Phase 1 立绘单点轻互动、十连戳单气泡互斥且计数重置后可反复触发", async () => {
  const hooks = componentHooks();
  const documentEvents = [];
  const windowEvents = [];
  const document = {
    dispatchEvent(event) { documentEvents.push(event); return true; },
  };
  const window = {
    requestAnimationFrame: (fn) => { fn(); return 1; },
    setTimeout: () => 1,
    clearTimeout() {},
    dispatchEvent(event) { windowEvents.push(event); return true; },
  };
  const cues = [];
  const eggs = [];
  let opened = 0;
  class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  const { emitFanBurst } = await loadClient("stores/fan.ts", ["emitFanBurst"], {
    document,
    CustomEvent,
    showToast() {},
  });
  const { MascotButton } = await loadClient("components/layout/MascotButton.tsx", ["MascotButton"], {
    ...hooks.bindings,
    window,
    document,
    CustomEvent,
    emitFanBurst,
    token: signal("token"),
    aiChatEnabled: signal(true),
    openChat() { opened += 1; },
    playFanSound() {},
    anniversaryLine: () => "",
    isMascotAnniversary: () => false,
    markEggFound: (id) => eggs.push(id),
    setActiveChatCue: (mascot) => cues.push(mascot),
  });

  for (let index = 0; index < 20; index += 1) {
    hooks.reset();
    let tree = MascotButton({ mascot: "sulong" });
    node(tree, (entry) => entry.type === "button").props.onClick();
    hooks.reset();
    tree = MascotButton({ mascot: "sulong" });
    const comboActive = [2, 5, 9, 12, 15, 19].includes(index);
    const speech = nodes(tree, (entry) => entry.props?.class?.startsWith("mascot-speech"));
    const combo = nodes(tree, (entry) => entry.props?.class === "mascot-combo-bubble");
    if (comboActive) {
      assert.equal(speech.length, 0, `第 ${index + 1} 次点击不应同时显示普通气泡`);
      assert.equal(combo.length, 1, `第 ${index + 1} 次点击只保留一个连击气泡`);
    } else {
      assert.equal(combo.length, 0, `第 ${index + 1} 次点击不应显示连击气泡`);
    }
  }
  assert.equal(opened, 0, "立绘点击绝不能直接弹开聊天");
  assert.equal(cues.length, 20);
  assert.ok(cues.every((mascot) => mascot === "sulong"));
  assert.equal(eggs.filter((id) => id === "ten-poke").length, 2, "10 次后归零，可再次触发十连戳");
  const bursts = documentEvents.filter((event) => event.type === "fan:burst");
  assert.equal(bursts.length, 2, "彩蛋必须派发到 document");
  assert.equal(bursts[0].detail.shape, "star");
  assert.equal(bursts[0].detail.count, 24);
  assert.equal(windowEvents.filter((event) => event.type === "fan:burst").length, 0, "不能只派发到 window");
});

test("Phase 1 FanMerchShelf 默认折叠，展开后 2 Tab 可撕签、点剧盲盒、翻票签与错喂", async () => {
  const hooks = componentHooks();
  const watchlistSignal = signal([]);
  const searches = [];
  const picks = [];
  const feeds = [];
  const toasts = [];
  const bursts = [];
  let fortuneDrawn = 0;
  const fanStats = signal({
    feedSulong: 2, feedPangbao: 1, wrongFeedSulong: false, wrongFeedPangbao: false,
    theaterSeenIds: [], eggsFound: [],
  });
  const bindings = {
    ...hooks.bindings,
    aiChatEnabled: signal(false),
    token: signal(""),
    watchlist: watchlistSignal,
    selectWatchlistItem: (item) => picks.push(item),
    searchDrama: (options) => searches.push(options.keyword),
    showToast: (message) => toasts.push(message),
    openChat() {},
    fanStats,
    readTodayFortune: () => null,
    drawDailyFortune: () => {
      fortuneDrawn += 1;
      return {
        id: "volt-heart", name: "十万伏特心动", grade: "上上签",
        luckyColor: "#ff9ec7", luckyColorName: "应援粉", sulong: "今天电量满格",
        pangbao: "咖啡正好温", genre: "高甜下饭", keyword: "高甜",
      };
    },
    recordFeed: (mascot, item) => {
      feeds.push([mascot, item]);
      return (mascot === "sulong" && item === "leaf") || (mascot === "pangbao" && item === "coffee");
    },
    quietMode: signal(false),
    playFanSound() {},
    emitFanBurst: (detail) => bursts.push(detail),
    dutyMascot: signal("sulong"),
    MOOD_BOXES: [{ id: "sweet", label: "🍬 想磕甜糖", keywords: ["高甜"] }],
    MOOD_FALLBACK_KEYWORDS: { sweet: ["高甜", "甜宠"], brain: [], laugh: [], cry: [], night: [] },
  };
  const { FanMerchShelf, FAN_TICKET_FLIPS } = await loadClient("components/search/FanMerchShelf.tsx", [
    "FanMerchShelf", "FAN_TICKET_FLIPS",
  ], bindings);

  let tree = FanMerchShelf();
  assert.equal(FAN_TICKET_FLIPS.length, 8);
  assert.equal(node(tree, (entry) => entry.props?.class === "fan-shelf-tab"), undefined);
  const toggle = node(tree, (entry) => entry.props?.class === "fan-shelf-toggle");
  assert.ok(toggle);
  toggle.props.onClick();
  hooks.reset();
  tree = FanMerchShelf();
  const tabs = nodes(tree, (entry) => entry.props?.role === "tab");
  assert.equal(tabs.length, 2);
  assert.match(text(tabs[0]), /今日签·盲盒/);
  assert.match(text(tabs[1]), /翻面票·投喂/);

  node(tree, (entry) => entry.props?.class === "fan-fortune-draw").props.onClick();
  assert.equal(fortuneDrawn, 1);
  hooks.reset();
  tree = FanMerchShelf();
  assert.match(text(tree), /十万伏特心动/);
  node(tree, (entry) => text(entry) === "🔍 按签搜好剧").props.onClick();
  assert.deepEqual(searches, ["高甜"]);

  hooks.reset();
  tree = FanMerchShelf();
  node(tree, (entry) => entry.type === "button" && entry.props?.class?.startsWith("fan-mood-capsule")).props.onClick();
  hooks.reset();
  tree = FanMerchShelf();
  assert.match(text(tree), /待看空空的/);
  node(tree, (entry) => text(entry) === "甜宠").props.onClick();
  assert.equal(searches.at(-1), "甜宠");

  watchlistSignal.value = [{ id: "w1", dramaName: "今晚开看" }];
  hooks.reset();
  tree = FanMerchShelf();
  node(tree, (entry) => entry.type === "button" && entry.props?.class?.startsWith("fan-mood-capsule")).props.onClick();
  hooks.reset();
  tree = FanMerchShelf();
  assert.match(text(tree), /今晚开看/);
  node(tree, (entry) => text(entry) === "▶ 立即开播").props.onClick();
  assert.equal(picks[0].id, "w1");

  tabs[1].props.onClick();
  hooks.reset();
  tree = FanMerchShelf();
  const flip = node(tree, (entry) => entry.props?.class?.includes("fan-flip-ticket"));
  flip.props.onClick();
  hooks.reset();
  tree = FanMerchShelf();
  assert.match(node(tree, (entry) => entry.props?.class?.includes("fan-flip-ticket")).props.class, /is-flipped/);

  const leaf = node(tree, (entry) => entry.props?.class === "fan-feed-button is-leaf");
  leaf.props.onClick({ currentTarget: null });
  assert.deepEqual(feeds[0], ["sulong", "leaf"]);
  const coffee = node(tree, (entry) => entry.props?.class === "fan-feed-button is-coffee");
  coffee.props.onClick({ currentTarget: null });
  assert.deepEqual(feeds[1], ["sulong", "coffee"]);
  assert.ok(toasts.some((message) => message.includes("错喂彩蛋")));
  assert.equal(bursts[0].shape, "leaf");
  assert.equal(bursts[0].count, 18);
});

test("Phase 1 搜索暗号按素龙/胖宝/双担分组触发彩蛋且纯净模式静默", async () => {
  const fan = await loadFan();
  assert.equal(fan.triggerSearchEasterEgg("普通剧名"), null);
  assert.equal(fan.document.events.length, 0);

  assert.equal(fan.triggerSearchEasterEgg("09170327"), "search-dual");
  assert.equal(fan.hasEgg("search-dual"), true);
  const dualBurst = fan.document.events.at(-1);
  assert.equal(dualBurst.type, "fan:burst");
  assert.equal(dualBurst.detail.shape, "confetti");
  assert.equal(dualBurst.detail.count, 28);
  assert.deepEqual(Array.from(dualBurst.detail.palette), ["#ff4f9a", "#9567c7", "#ffd166"]);
  assert.match(fan.toasts.at(-1).message, /双担暗号/);
  assert.equal(fan.toasts.at(-1).tone, "ok");

  assert.equal(fan.triggerSearchEasterEgg("汪苏泷 十万伏特"), "search-sulong");
  assert.equal(fan.hasEgg("search-sulong"), true);
  assert.equal(fan.document.events.at(-1).detail.count, 22);
  assert.match(fan.toasts.at(-1).message, /素龙/);

  assert.equal(fan.triggerSearchEasterEgg("JJ20 Miracle"), "search-pangbao");
  assert.equal(fan.hasEgg("search-pangbao"), true);
  assert.deepEqual(Array.from(fan.document.events.at(-1).detail.palette), ["#9567c7", "#c4a7ff", "#ffd166"]);
  assert.match(fan.toasts.at(-1).message, /胖宝/);

  const eventCount = fan.document.events.length;
  const toastCount = fan.toasts.length;
  fan.setQuietMode(true);
  assert.equal(fan.triggerSearchEasterEgg("0917 圣所"), null);
  assert.equal(fan.document.events.length, eventCount, "纯净模式不派发粒子");
  assert.equal(fan.toasts.length, toastCount, "纯净模式不弹提示");
});

test("Phase 1 搜索彩蛋只做旁路点缀，不阻断正常 /api/search 请求", async () => {
  const calls = [];
  const eggs = [];
  const store = await loadClient("stores/search.ts", ["searchDrama", "searchKeyword"], {
    localStorage: memoryStorage(),
    apiRequest: async (url) => { calls.push(url); return { results: [] }; },
    triggerSearchEasterEgg: (keyword) => { eggs.push(keyword); return "search-sulong"; },
  });
  await store.searchDrama({ keyword: "汪苏泷" });
  assert.deepEqual(eggs, ["汪苏泷"]);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^\/api\/search\?wd=/);
  assert.equal(store.searchKeyword.value, "汪苏泷");
  await store.searchDrama({ keyword: "汪苏泷", page: 2, url: "/dytt/vod/1.html" });
  assert.deepEqual(eggs, ["汪苏泷"], "翻页不应重复触发暗号提示");
  assert.equal(calls.length, 2);
});

test("Phase 1 灯控台进聊天先收起面板，五连点灯控台派发 document 粒子", async () => {
  const hooks = componentHooks();
  const prefs = signal({ theme: "dual", quietMode: false, lightStrip: false, soundEnabled: false, nickname: "" });
  const panelOpen = signal(true);
  const bursts = [];
  const opened = [];
  const { FanControlPanel } = await loadClient("components/layout/FanControlPanel.tsx", ["FanControlPanel"], {
    ...hooks.bindings,
    authStatus: signal("authenticated"),
    token: signal("token"),
    aiChatEnabled: signal(true),
    fanPrefs: prefs,
    fanPanelOpen: panelOpen,
    dutyMascot: signal("pangbao"),
    FAN_THEME_META: {
      dual: { label: "粉紫双担", hint: "暖纸手账" },
      sulong: { label: "十万伏特·粉金", hint: "粉金应援" },
      pangbao: { label: "圣所·星海紫", hint: "星海紫" },
      midnight: { label: "深夜放映室", hint: "护眼夜底" },
    },
    FAN_THEME_ORDER: ["dual", "sulong", "pangbao", "midnight"],
    setFanTheme() {},
    setQuietMode() {},
    setLightStrip() {},
    setSoundEnabled() {},
    setFanNickname() {},
    markEggFound() {},
    emitFanBurst: (detail) => bursts.push(detail),
    playFanSound() {},
    showToast() {},
    openChat: (mascot, fresh) => opened.push([mascot, fresh]),
  });

  let tree = FanControlPanel({ variant: "popover" });
  const kicker = node(tree, (entry) => entry.props?.class === "fan-panel-kicker");
  for (let index = 0; index < 5; index += 1) kicker.props.onClick();
  assert.equal(bursts.length, 1);
  assert.equal(bursts[0].count, 26);
  assert.equal(bursts[0].shape, "star");

  hooks.reset();
  tree = FanControlPanel({ variant: "popover" });
  const chat = node(tree, (entry) => entry.props?.class?.includes("fan-panel-chat"));
  assert.ok(chat);
  chat.props.onClick();
  assert.equal(panelOpen.value, false);
  assert.deepEqual(opened, [["pangbao", true]]);
});

test("Phase 1 桌面灯控浮窗锁定 modal 类并在关闭时还原焦点", async () => {
  const hooks = componentHooks();
  const classes = new Set();
  let focused = null;
  const previous = { isConnected: true, focus(options) { focused = options; } };
  const document = {
    body: {
      classList: {
        contains: (name) => classes.has(name),
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
      },
    },
    activeElement: previous,
  };
  const window = {
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
  };
  const panelOpen = signal(true);
  const { FanControlPopover } = await loadClient("components/layout/FanControlPopover.tsx", ["FanControlPopover"], {
    ...hooks.bindings,
    document,
    window,
    fanPanelOpen: panelOpen,
    hasOpenSheet: signal(false),
    FanControlPanel: "panel",
  });
  const tree = FanControlPopover();
  assert.ok(tree);
  const cleanup = hooks.effects[0]();
  assert.equal(classes.has("has-modal-open"), true);
  cleanup();
  assert.equal(classes.has("has-modal-open"), false);
  assert.equal(focused?.preventScroll, true);
});

test("Phase 1 舞台相声初始化即记录当前段子，换一段排除当前内容", async () => {
  const hooks = componentHooks();
  const seen = [];
  const excludes = [];
  const scripts = [
    { id: "first", sulong: "第一段素龙", pangbao: "第一段胖宝" },
    { id: "second", sulong: "第二段素龙", pangbao: "第二段胖宝" },
  ];
  const { TheaterBanner } = await loadClient("components/layout/TheaterBanner.tsx", ["TheaterBanner"], {
    ...hooks.bindings,
    authStatus: signal("authenticated"),
    quietMode: signal(false),
    fanStats: signal({ theaterSeenIds: [] }),
    markTheaterSeen: (id) => seen.push(id),
    pickTheaterScript: (seenIds, exclude) => {
      excludes.push(exclude);
      return exclude === "first" ? scripts[1] : scripts[0];
    },
  });
  let tree = TheaterBanner();
  assert.match(text(tree), /第一段素龙/);
  hooks.effects[0]();
  assert.deepEqual(seen, ["first"], "首屏段子应立即记为已看");
  node(tree, (entry) => entry.props?.class === "theater-next").props.onClick();
  assert.deepEqual(excludes, [undefined, "first"]);
  hooks.reset();
  tree = TheaterBanner();
  assert.match(text(tree), /第二段素龙/);
});

test("Phase 1 fan:burst 由 document 驱动场景粒子，遵守 120 上限与 covered 暂停", async () => {
  class Events {
    listeners = new Map();
    addEventListener(type, callback) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(callback);
    }
    removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback); }
    dispatchEvent(event) {
      for (const callback of this.listeners.get(event.type) || []) callback(event);
      return true;
    }
    get count() { return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0); }
  }
  class CustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  }
  function environment({ reduced = false } = {}) {
    const window = new Events();
    const document = new Events();
    document.hidden = false;
    const motion = Object.assign(new Events(), { matches: reduced });
    const pointer = Object.assign(new Events(), { matches: false });
    const frames = new Map();
    let sequence = 0;
    let draws = 0;
    window.innerWidth = 1000;
    window.innerHeight = 800;
    window.devicePixelRatio = 3;
    window.matchMedia = (query) => query.includes("coarse") ? pointer : motion;
    window.requestAnimationFrame = (fn) => { frames.set(++sequence, fn); return sequence; };
    window.cancelAnimationFrame = (id) => frames.delete(id);
    window.setTimeout = () => ++sequence;
    window.clearTimeout = () => {};
    const context = new Proxy({}, {
      get: (_, key) => key === "save" ? () => { draws += 1; } : () => {},
    });
    const canvas = { style: {}, getContext: () => context };
    const shell = { style: { setProperty() {} } };
    const state = { chatOpen: signal(false), playbackPhase: signal("idle"), mediaPlayer: signal(null) };
    return {
      window, document, motion, pointer, frames, canvas, shell, state,
      get draws() { return draws; },
      tick() {
        const pending = [...frames.values()];
        frames.clear();
        pending.forEach((fn) => fn(16.67));
      },
    };
  }

  const env = environment();
  const { mountSceneEffects } = await loadClient("features/sceneEffects.ts", ["mountSceneEffects"], {
    ...env,
    CustomEvent,
    Element: class {},
  });
  const dispose = mountSceneEffects(env.canvas, env.shell, env.state);
  env.tick();
  const ambient = env.draws;
  assert.ok(ambient > 0);

  env.document.dispatchEvent(new CustomEvent("fan:burst", {
    detail: { palette: ["#ff4f9a"], shape: "confetti", count: 28, x: 100, y: 100 },
  }));
  env.tick();
  assert.equal(env.draws - ambient, ambient + 28, "document 派发应真实增加粒子绘制");

  env.document.dispatchEvent(new CustomEvent("fan:burst", {
    detail: { palette: ["#9567c7"], shape: "star", count: 500, x: 100, y: 100 },
  }));
  const beforeCap = env.draws;
  env.tick();
  assert.equal(env.draws - beforeCap, 120, "总粒子数必须封顶 120");

  env.state.chatOpen.value = true;
  const coveredDraws = env.draws;
  env.document.dispatchEvent(new CustomEvent("fan:burst", { detail: { count: 20 } }));
  assert.equal(env.draws, coveredDraws, "covered 时不再绘制");
  assert.equal(env.frames.size, 0);
  dispose();

  const reduced = environment({ reduced: true });
  const reducedModule = await loadClient("features/sceneEffects.ts", ["mountSceneEffects"], {
    ...reduced,
    CustomEvent,
    Element: class {},
  });
  const disposeReduced = reducedModule.mountSceneEffects(reduced.canvas, reduced.shell, reduced.state);
  const reducedDraws = reduced.draws;
  reduced.document.dispatchEvent(new CustomEvent("fan:burst", { detail: { count: 30 } }));
  assert.equal(reduced.draws, reducedDraws, "减少动态偏好下不追加爆发粒子");
  disposeReduced();
});

test("Phase 1 深夜模式强调色与亮黄铭牌对比度回归", async () => {
  const [tokens, layout, base, views] = await Promise.all([
    fs.readFile(path.join(ROOT, "src/client/styles/tokens.css"), "utf8"),
    fs.readFile(path.join(ROOT, "src/client/styles/layout.css"), "utf8"),
    fs.readFile(path.join(ROOT, "src/client/styles/base.css"), "utf8"),
    fs.readFile(path.join(ROOT, "src/client/styles/views.css"), "utf8"),
  ]);
  assert.match(tokens, /--ink-on-accent:\s*#291f29/);
  assert.match(tokens, /:root\[data-theme="midnight"\][\s\S]*?--ink-on-accent:\s*#150f1d/);
  assert.match(tokens, /:root\[data-theme="midnight"\][\s\S]*?--brand-purple-deep:\s*#d9c2ff/);
  assert.doesNotMatch(tokens, /--brand-purple-deep:\s*#9168c9/);
  assert.match(layout, /\.hero-kicker\s*\{[^}]*color:\s*var\(--ink-on-accent\)/s);
  assert.match(layout, /\.hero-kicker\s*\{[^}]*border:\s*1px solid var\(--ink-on-accent\)/s);
  assert.doesNotMatch(base, /#decdf5/);
  assert.match(base, /\.btn-tool-accent:hover[^{]*\{[^}]*background:\s*var\(--surface-accent-hover\)/s);
  assert.match(views, /:root\[data-theme="midnight"\] \.mascot-chat-speak\.is-speaking[\s\S]*?color:\s*#150f1d/);
});

test("Phase 1 移动端触控热区、检票条位置与歌词完整换行回归", async () => {
  const [tokens, layout, views] = await Promise.all([
    fs.readFile(path.join(ROOT, "src/client/styles/tokens.css"), "utf8"),
    fs.readFile(path.join(ROOT, "src/client/styles/layout.css"), "utf8"),
    fs.readFile(path.join(ROOT, "src/client/styles/views.css"), "utf8"),
  ]);
  assert.match(layout, /\.ticket-punch-toast\s*\{[^}]*top:\s*calc\(env\(safe-area-inset-top,\s*0px\)\s*\+\s*78px\)/s);
  assert.match(layout, /\.theater-next\s*\{[^}]*min-height:\s*44px/s);
  assert.match(layout, /@media \(max-width: 419px\)[\s\S]*?\.toolbar-button\s*\{[^}]*min-width:\s*52px[^}]*min-height:\s*44px/s);
  assert.match(layout, /\.mascot-combo-bubble\s*\{[^}]*animation:\s*combo-pop/s);
  assert.match(layout, /@keyframes combo-pop\s*\{[^}]*opacity/s);
  assert.match(views, /\.player-watchlist-toggle\s*\{[^}]*min-height:\s*44px/s);
  assert.match(views, /\.mascot-chat-image-remove::after\s*\{[^}]*inset:\s*-11px/s);
  assert.match(views, /\.episode-filter-clear::after\s*\{[^}]*inset:\s*-10px/s);
  assert.match(views, /@media \(max-width: 639px\)[\s\S]*?\.fan-shelf-head\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(views, /@media \(max-width: 639px\)[\s\S]*?\.fan-ticket-line\s*\{[^}]*grid-area:\s*line[^}]*white-space:\s*normal/s);
  assert.match(tokens, /--surface-accent-hover:\s*#decdf5/);
});
