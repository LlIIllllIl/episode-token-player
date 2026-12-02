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

test("粉紫应援配色保留左右双色撞色骨架并剔除橄榄绿", async () => {
  const [tokensCss, layoutCss, baseCss, viewsCss] = await Promise.all([
    fs.readFile(path.join(ROOT, "src/client/styles/tokens.css"), "utf8"),
    fs.readFile(path.join(ROOT, "src/client/styles/layout.css"), "utf8"),
    fs.readFile(path.join(ROOT, "src/client/styles/base.css"), "utf8"),
    fs.readFile(path.join(ROOT, "src/client/styles/views.css"), "utf8"),
  ]);

  assert.doesNotMatch(tokensCss, /#4f8d3d|#356a28|#72c9a1/);
  assert.match(tokensCss, /--brand-pink:\s*#ff4f9a/);
  assert.match(tokensCss, /--brand-purple:\s*#9567c7/);
  assert.match(layoutCss, /\.shell::before/);
  assert.match(layoutCss, /\.shell::after/);
  assert.match(layoutCss, /\.hero-stage::before[\s\S]*opacity:\s*0\.28/);
  assert.match(baseCss, /-4px 5px 0 var\(--brand-pink\)/);
  assert.match(baseCss, /4px -4px 0 var\(--brand-purple\)/);
  assert.match(viewsCss, /\.search-empty-state\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(viewsCss, /\.fan-ticket-strip\s*\{[\s\S]*?grid-template-columns:\s*auto\s+minmax\(0,\s*1fr\)\s+auto/);
});

test("FanMerchShelf 渲染单行紧凑双担歌词票根且支持切换", async () => {
  const hooks = componentHooks();
  const { FanMerchShelf, FAN_TICKET_LYRICS } = await loadClient("components/search/FanMerchShelf.tsx", [
    "FanMerchShelf", "FAN_TICKET_LYRICS",
  ], {
    ...hooks.bindings,
    aiChatEnabled: signal(false),
    token: signal(""),
    watchlist: signal([]),
    selectWatchlistItem() {},
    searchDrama() {},
    showToast() {},
    openChat() {},
    fanStats: signal({
      feedSulong: 0, feedPangbao: 0, wrongFeedSulong: false, wrongFeedPangbao: false,
      theaterSeenIds: [], eggsFound: [],
    }),
    readTodayFortune: () => null,
    drawDailyFortune: () => ({
      id: "volt-heart", name: "十万伏特心动", grade: "上上签",
      luckyColor: "#ff9ec7", luckyColorName: "应援粉", sulong: "今天电量满格",
      pangbao: "咖啡正好温", genre: "高甜下饭", keyword: "高甜",
    }),
    recordFeed: () => true,
    emitFanBurst() {},
    quietMode: signal(false),
    playFanSound() {},
    dutyMascot: signal("sulong"),
    MOOD_BOXES: [],
    MOOD_FALLBACK_KEYWORDS: { sweet: [], brain: [], laugh: [], cry: [], night: [] },
  });

  let tree = FanMerchShelf();
  assert.equal(FAN_TICKET_LYRICS.length, 8);
  assert.equal(nodes(tree, (entry) => entry.props?.class?.includes("merch-pin-badge")).length, 0);
  const strip = node(tree, (entry) => entry.props?.class?.includes("fan-ticket-strip"));
  assert.ok(strip);
  assert.match(strip.props.class, /is-sulong/);
  assert.match(text(tree), /0917 × 0327/);
  assert.match(text(tree), new RegExp(FAN_TICKET_LYRICS[0].song));

  strip.props.onClick();
  hooks.reset();
  tree = FanMerchShelf();
  const nextStrip = node(tree, (entry) => entry.props?.class?.includes("fan-ticket-strip"));
  assert.match(nextStrip.props.class, /is-pangbao/);
  assert.match(text(tree), new RegExp(FAN_TICKET_LYRICS[1].song));
});

test("LoginView 展示 0917×0327 贴纸与明文暗号输入", async () => {
  const hooks = componentHooks();
  const { LoginView } = await loadClient("components/auth/LoginView.tsx", ["LoginView"], {
    ...hooks.bindings,
    token: signal(""),
    login() {},
    loginMessage: signal({ text: "", tone: "" }),
    loginSubmitting: signal(false),
  });
  const tree = LoginView();
  assert.match(text(tree), /0917 × 0327/);
  assert.match(text(tree), /黎明换来什么/);
  const input = node(tree, (entry) => entry.type === "input");
  assert.equal(input.props.type, "text");
});

test("TopBar 展示 ROMANOVA × SANCTUARY 应援铭牌", async () => {
  const { TopBar } = await loadClient("components/layout/TopBar.tsx", ["TopBar"], {
    _jsx: (type, props) => ({ type, props }),
    _jsxs: (type, props) => ({ type, props }),
    _Fragment: "fragment",
    authStatus: signal("authenticated"),
    logout() {},
    openSearchPage() {},
    route: signal("search"),
    isMobile: signal(false),
    fanPanelOpen: signal(false),
    BottomSheet: "sheet",
    FanControlPopover: "popover",
  });
  const tree = TopBar();
  assert.match(text(tree), /ROMANOVA × SANCTUARY/);
});
