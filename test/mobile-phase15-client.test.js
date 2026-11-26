"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const vm = require("node:vm");
const { signal, effect } = require("@preact/signals");
const ROOT = path.resolve(__dirname, "..");

async function loadClient(file, names, bindings = {}) {
  const { transformWithOxc } = await import("vite");
  const source = await fs.readFile(path.join(ROOT, "src/client", file), "utf8");
  const { code } = await transformWithOxc(source, file, { jsx: { runtime: "automatic", importSource: "preact" } });
  const executable = code.replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/\bexport (?=(?:async )?(?:function|const|class))/g, "");
  const context = vm.createContext({ signal, effect, console, URL, AbortController, ...bindings });
  vm.runInContext(`${executable}\nglobalThis.result = { ${names.join(", ")} };`, context, { filename: file });
  return context.result;
}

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
  fire(type, detail = {}) { this.dispatchEvent({ type, ...detail }); }
  get count() { return [...this.listeners.values()].reduce((sum, listeners) => sum + listeners.size, 0); }
}

function sceneEnvironment({ coarse = false, reduced = false } = {}) {
  const window = new Events();
  const document = new Events();
  document.hidden = false;
  const motion = Object.assign(new Events(), { matches: reduced });
  const pointer = Object.assign(new Events(), { matches: coarse });
  const frames = new Map();
  const timers = new Map();
  let sequence = 0;
  window.innerWidth = 1000;
  window.innerHeight = 800;
  window.devicePixelRatio = 3;
  window.matchMedia = (query) => query.includes("coarse") ? pointer : motion;
  window.requestAnimationFrame = (fn) => { frames.set(++sequence, fn); return sequence; };
  window.cancelAnimationFrame = (id) => frames.delete(id);
  window.setTimeout = (fn) => { timers.set(++sequence, fn); return sequence; };
  window.clearTimeout = (id) => timers.delete(id);
  let draws = 0;
  let clears = 0;
  const context = new Proxy({}, { get: (_, key) => {
    if (key === "save") return () => { draws += 1; };
    if (key === "clearRect") return () => { clears += 1; };
    return () => {};
  } });
  const canvas = { style: {}, getContext: () => context };
  const properties = {};
  const shell = { style: { setProperty: (key, value) => { properties[key] = value; } } };
  const state = { chatOpen: signal(false), playbackPhase: signal("idle"), mediaPlayer: signal(null) };
  class Element {
    closest() { return this; }
    getBoundingClientRect() { return { left: 10, top: 20, width: 60, height: 80 }; }
  }
  return {
    window, document, motion, pointer, frames, timers, canvas, shell, state, Element, properties,
    get draws() { return draws; }, get clears() { return clears; },
    tick(time = 16.67) {
      const pending = [...frames.values()]; frames.clear();
      pending.forEach((fn) => fn(time));
    },
    flushTimers() { const pending = [...timers.values()]; timers.clear(); pending.forEach((fn) => fn()); },
  };
}

async function mountScene(options) {
  const env = sceneEnvironment(options);
  const { mountSceneEffects } = await loadClient("features/sceneEffects.ts", ["mountSceneEffects"], env);
  env.dispose = mountSceneEffects(env.canvas, env.shell, env.state);
  return env;
}

test("Phase 1.5 粒子订阅延迟挂载的播放器、真实事件和聊天信号，卸载清理全部监听", async () => {
  const env = await mountScene();
  assert.equal(env.frames.size, 1);
  env.tick();
  const player = Object.assign(new Events(), { paused: true, ended: false });
  env.state.mediaPlayer.value = player;
  assert.equal(player.count, 5);
  for (const [start, stop] of [["play", "pause"], ["playing", "ended"], ["play", "emptied"]]) {
    player.fire(start);
    assert.equal(env.frames.size, 0);
    assert.equal(env.canvas.style.opacity, "0");
    const clears = env.clears;
    env.flushTimers();
    assert.ok(env.clears > clears);
    player.fire(stop);
    assert.equal(env.frames.size, 1);
  }
  env.state.playbackPhase.value = "playing";
  assert.equal(env.frames.size, 0);
  env.state.chatOpen.value = true;
  env.state.playbackPhase.value = "ready";
  assert.equal(env.frames.size, 0);
  env.state.chatOpen.value = false;
  assert.equal(env.frames.size, 1);
  // 淡出尚未结束就恢复时，不允许旧定时器擦掉新画面。
  assert.equal(env.timers.size, 0);
  const replacement = Object.assign(new Events(), { paused: false, ended: false });
  env.state.mediaPlayer.value = replacement;
  assert.equal(player.count, 0);
  assert.equal(env.frames.size, 0);
  env.state.mediaPlayer.value = null;
  assert.equal(replacement.count, 0);
  assert.equal(env.frames.size, 1);
  env.dispose();
  assert.equal(env.window.count + env.document.count + env.motion.count + env.pointer.count, 0);
  assert.equal(env.frames.size + env.timers.size, 0);
  env.state.chatOpen.value = true;
  env.state.chatOpen.value = false;
  assert.equal(env.frames.size, 0);
});

test("Phase 1.5 桌面视差与烟花沿用视觉参数，移动端 1x DPR 和 10 粒子", async () => {
  const desktop = await mountScene();
  assert.equal(desktop.canvas.width, 2000);
  desktop.window.fire("pointermove", { clientX: 1000, clientY: 800 });
  desktop.tick();
  assert.equal(desktop.draws, 19);
  assert.notEqual(desktop.properties["--scene-x"], "0.00px");
  desktop.document.fire("mascot:react", { target: new desktop.Element(), detail: { mascot: "pangbao" } });
  desktop.tick(33.34);
  assert.equal(desktop.draws, 19 + 19 + 13);
  desktop.dispose();
  const mobile = await mountScene({ coarse: true });
  assert.equal(mobile.canvas.width, 1000);
  mobile.window.fire("pointermove", { clientX: 1000, clientY: 800 });
  mobile.tick();
  assert.equal(mobile.draws, 10);
  assert.equal(mobile.properties["--scene-x"], "0px");
  mobile.dispose();
});

test("Phase 1.5 减少动态效果仅画静态帧，后台暂停并响应偏好切换", async () => {
  const env = await mountScene({ reduced: true });
  assert.equal(env.frames.size, 0);
  const draws = env.draws;
  assert.ok(draws > 0);
  env.document.fire("mascot:react", { target: new env.Element() });
  assert.equal(env.draws, draws);
  env.state.chatOpen.value = true;
  assert.equal(env.frames.size + env.timers.size, 0);
  env.state.chatOpen.value = false;
  env.motion.matches = false;
  env.motion.fire("change");
  assert.equal(env.frames.size, 1);
  env.document.hidden = true;
  env.document.fire("visibilitychange");
  assert.equal(env.frames.size + env.timers.size, 0);
  env.document.hidden = false;
  env.document.fire("visibilitychange");
  assert.equal(env.frames.size, 1);
  env.dispose();
});

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

async function loadPersistence(sessionStorage) {
  return loadClient("stores/chatPersistence.ts", ["readChatHistories", "persistChatHistories", "CHAT_SESSION_KEY"], { sessionStorage });
}

function sampleHistories() {
  return {
    sulong: [{ id: "u1", role: "user", content: "想看音乐电影", images: ["data:image/png;base64," + "x".repeat(300000)] }],
    pangbao: [{ id: "a1", role: "assistant", content: "为你找到这些", streaming: true, searches: [{
      keyword: "音乐", paging: true,
      pagination: { currentPage: 1, totalPages: 2, next: { page: 2, url: "/api/search?wd=music&page=2" } },
      results: [{ title: "音乐电影", detailUrl: "/api/vod/42.html", cover: "data:image/png;base64," + "y".repeat(300000), actors: "演员" }],
    }] }],
  };
}

test("Phase 1.5 两角色文本与搜片可刷新恢复，快照不含 Base64 或临时状态", async () => {
  const storage = memoryStorage();
  const first = await loadPersistence(storage);
  first.persistChatHistories(sampleHistories());
  const raw = storage.getItem(first.CHAT_SESSION_KEY);
  assert.doesNotMatch(raw, /base64|streaming|paging|images/);
  const refreshed = await loadPersistence(storage);
  const restored = refreshed.readChatHistories();
  assert.equal(restored.sulong[0].content, "想看音乐电影");
  assert.equal(restored.pangbao[0].searches[0].results[0].detailUrl, "/api/vod/42.html");
  assert.equal(restored.pangbao[0].searches[0].pagination.next.page, 2);
});

test("Phase 1.5 损坏快照、禁用存储及配额不足均可降级，并限制历史体积", async () => {
  const storage = memoryStorage();
  const persistence = await loadPersistence(storage);
  storage.setItem(persistence.CHAT_SESSION_KEY, "{broken");
  assert.equal(persistence.readChatHistories().sulong.length, 0);
  storage.setItem(persistence.CHAT_SESSION_KEY, JSON.stringify({ sulong: [null, { id: "bad", role: "admin" }] }));
  assert.equal(persistence.readChatHistories().sulong.length, 0);
  const large = sampleHistories();
  large.sulong = Array.from({ length: 80 }, (_, id) => ({ id: `${id}`, role: "user", content: "文".repeat(3000) }));
  persistence.persistChatHistories(large);
  const restored = persistence.readChatHistories();
  assert.ok(restored.sulong.length <= 24);
  assert.ok(restored.sulong.reduce((sum, item) => sum + item.content.length, 0) <= 13000);
  assert.ok(storage.getItem(persistence.CHAT_SESSION_KEY).length <= 256 * 1024);
  const results = Array.from({ length: 50 }, (_, id) => ({
    title: `影片${id}`, detailUrl: `/api/vod/${id}.html`, desc: "文".repeat(1000), actors: "人".repeat(500),
  }));
  const manyResults = { sulong: [], pangbao: [] };
  for (const persona of Object.keys(manyResults)) {
    manyResults[persona] = Array.from({ length: 12 }, (_, id) => ({
      id: `${persona}-${id}`, role: "assistant", content: "搜片结果", searches: [{ keyword: "电影", results }],
    }));
  }
  persistence.persistChatHistories(manyResults);
  assert.ok(storage.getItem(persistence.CHAT_SESSION_KEY).length <= 256 * 1024);
  const broken = await loadPersistence({ getItem() { throw Error("denied"); }, setItem() { throw Error("quota"); }, removeItem() { throw Error("denied"); } });
  assert.equal(broken.readChatHistories().sulong.length, 0);
  assert.doesNotThrow(() => broken.persistChatHistories(sampleHistories()));
  const quota = await loadPersistence({ ...storage, setItem() { throw Error("quota"); } });
  quota.persistChatHistories(sampleHistories());
  assert.equal(storage.getItem(persistence.CHAT_SESSION_KEY), null);
});

test("Phase 1.5 清空当前角色同步持久化，logout 使用 resetChat 清除整个会话", async () => {
  const storage = memoryStorage();
  const persistence = await loadPersistence(storage);
  persistence.persistChatHistories(sampleHistories());
  const chat = await loadClient("stores/chat.ts", ["clearChatConversation", "resetChat", "chatHistories", "loadChatSearchPage"], {
    ...persistence,
    createSpeechController: () => ({ isSupported: () => false, stop() {} }),
    confirmAction: async () => true,
  });
  await chat.clearChatConversation();
  assert.equal(persistence.readChatHistories().sulong.length, 0);
  assert.equal(persistence.readChatHistories().pangbao.length, 1);
  const auth = await loadClient("stores/auth.ts", ["logout"], {
    resetChat: chat.resetChat, token: signal("test"),
    resetPlayer() {}, resetLibrary() {}, clearSearchResults() {}, resetVodSources() {},
    bumpAuthSessionSerial() {}, clearToken() {}, clearPlaybackCache() {}, setRoute() {},
  });
  auth.logout();
  assert.equal(chat.chatHistories.value.pangbao.length, 0);
  assert.equal(storage.getItem(persistence.CHAT_SESSION_KEY), null);
});

test("Phase 1.5 退出后迟到的搜片分页响应不能重新写回会话", async () => {
  const storage = memoryStorage();
  const persistence = await loadPersistence(storage);
  persistence.persistChatHistories(sampleHistories());
  let finishRequest;
  const document = Object.assign(new Events(), { body: { classList: { remove() {} } } });
  const chat = await loadClient("stores/chat.ts", ["chatOpen", "chatStatus", "activePersona", "resetChat", "loadChatSearchPage"], {
    ...persistence, document,
    CustomEvent: class { constructor(type) { this.type = type; } },
    createSpeechController: () => ({ isSupported: () => false, stop() {} }),
    apiRequest: () => new Promise((resolve) => { finishRequest = resolve; }),
    URLSearchParams, normalizeChatPagination: (value) => value,
  });
  chat.chatOpen.value = true;
  chat.activePersona.value = "pangbao";
  const pending = chat.loadChatSearchPage("a1", 0, { page: 2, url: "/api/search?page=2" });
  assert.equal(chat.chatStatus.value.text, "正在加载第 2 页…");
  chat.resetChat();
  finishRequest({ results: [{ title: "迟到的影片", detailUrl: "/api/vod/2.html" }] });
  await pending;
  assert.equal(storage.getItem(persistence.CHAT_SESSION_KEY), null);
});

function componentHooks() {
  const refs = [];
  const effects = [];
  let draft = "";
  const jsx = (type, props) => ({ type, props });
  return {
    refs, effects,
    bindings: {
      _jsx: jsx, _jsxs: jsx, _Fragment: "fragment",
      useId: () => "test-heading",
      useRef: () => { const ref = { current: null }; refs.push(ref); return ref; },
      useEffect: (fn) => effects.push(fn), useLayoutEffect: (fn) => effects.push(fn),
      useState: () => [draft, (value) => { draft = value; }],
    },
  };
}

function findNode(tree, predicate) {
  if (!tree || typeof tree !== "object") return null;
  if (predicate(tree)) return tree;
  for (const child of [tree.props?.children].flat(Infinity)) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
}

test("Phase 1.5 ResumePrompt 支持 Escape 继续、双向 Tab 循环与监听清理", async () => {
  const hooks = componentHooks();
  const window = Object.assign(new Events(), { requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {} });
  const document = { activeElement: null };
  class HTMLElement {
    isConnected = true;
    focus() { document.activeElement = this; }
  }
  const previous = new HTMLElement(); document.activeElement = previous;
  const choices = [];
  const { ResumePrompt } = await loadClient("components/player/ResumePrompt.tsx", ["ResumePrompt"], {
    ...hooks.bindings, window, document, HTMLElement,
    resumePrompt: signal({ progressSeconds: 123 }), resolveResumePrompt: (value) => choices.push(value),
  });
  ResumePrompt();
  const resume = new HTMLElement(), restart = new HTMLElement();
  hooks.refs[0].current = resume;
  hooks.refs[1].current = restart;
  const cleanup = hooks.effects[0]();
  assert.equal(document.activeElement, resume);
  const key = (key, shiftKey = false) => window.fire("keydown", { key, shiftKey, preventDefault() {}, stopPropagation() {} });
  key("Tab"); assert.equal(document.activeElement, restart);
  key("Tab"); assert.equal(document.activeElement, resume);
  key("Tab", true); assert.equal(document.activeElement, restart);
  key("Tab", true); assert.equal(document.activeElement, resume);
  document.activeElement = previous;
  key("Tab"); assert.equal(document.activeElement, restart);
  key("Escape"); assert.deepEqual(choices, [123]);
  cleanup();
  assert.equal(window.count, 0);
  assert.equal(document.activeElement, previous);
});

test("Phase 1.5 聊天头像声波随朗读激活，输入高度封顶 120px 并在清空后收缩", async () => {
  const hooks = componentHooks();
  const bindings = {
    ...hooks.bindings,
    chatOpen: signal(true), activePersona: signal("sulong"), PERSONAS: { sulong: { name: "素龙" } },
    chatHistories: signal({ sulong: [] }), chatBusy: signal(false), chatPageBusy: signal(false),
    chatStatus: signal({ text: "", tone: "" }), pendingImages: signal([]), speakingMessageId: signal("msg1"),
    speechSupported: signal(true), closeChat() {}, MAX_USER_IMAGES: 4, stopChatGeneration() {},
  };
  const { MascotChatSheet } = await loadClient("components/chat/MascotChatSheet.tsx", ["MascotChatSheet"], bindings);
  const tree = MascotChatSheet();
  const portrait = findNode(tree, (node) => node.props?.class?.includes("mascot-chat-portrait"));
  assert.match(portrait.props.class, /is-speaking/);
  const wave = findNode(portrait, (node) => node.props?.class === "mascot-chat-soundwave");
  assert.equal(wave.props.children.length, 4);
  assert.equal(wave.props["aria-hidden"], "true");
  const textarea = { style: {}, offsetHeight: 48, clientHeight: 44, scrollHeight: 300 };
  hooks.refs[1].current = textarea;
  hooks.effects[2]();
  assert.equal(textarea.style.height, "120px");
  assert.equal(textarea.style.overflowY, "auto");
  textarea.scrollHeight = 44;
  hooks.effects[2]();
  assert.equal(textarea.style.height, "48px");
  assert.equal(textarea.style.overflowY, "hidden");
});

test("Phase 1.5 片源表单原生约束与后端一致，并验证 URL 的账号、协议、参数与路径", async () => {
  const hooks = componentHooks();
  const bindings = {
    ...hooks.bindings, BottomSheet: "sheet", CollectionSkeletonList: "skeleton",
    vodSheetOpen: signal(true), vodEditingSource: signal(null), vodFormOpen: signal(true),
    vodLoading: signal(false), vodSaving: signal(false), vodRemovingId: signal(""),
    vodListMessage: signal({}), vodFormMessage: signal({}), sortedVodSources: () => [],
    closeVodSourceSheet() {}, cancelVodSourceEditor() {},
  };
  const { VodSourceSheet, validateSourceUrl } = await loadClient("components/vod/VodSourceSheet.tsx", ["VodSourceSheet", "validateSourceUrl"], bindings);
  const tree = VodSourceSheet();
  const id = findNode(tree, (node) => node.props?.["aria-describedby"] === "vod-id-hint").props;
  assert.equal(id.required, true); assert.equal(id.maxLength, 32);
  const pattern = new RegExp(`^(?:${id.pattern})$`, "v");
  assert.ok(pattern.test("a-source_2")); assert.ok(!pattern.test("2invalid")); assert.ok(!pattern.test("Upper"));
  const name = findNode(tree, (node) => node.props?.["aria-describedby"] === "vod-name-hint").props;
  assert.equal(name.required, true); assert.equal(name.maxLength, 120);
  assert.equal(name.pattern, ".*\\S.*");
  const namePattern = new RegExp(name.pattern, "v");
  assert.equal(namePattern.test("   "), false);
  assert.equal(namePattern.test("电影天堂"), true);
  assert.equal(namePattern.test("  有效片源  "), true);
  assert.equal(new RegExp(`^(?:${name.pattern})$`, "v").test("电影天堂"), true);
  const api = findNode(tree, (node) => node.props?.["aria-describedby"] === "vod-api-hint").props;
  assert.equal(api.required, true); assert.equal(api.type, "url"); assert.equal(api.maxLength, 2048);
  const priority = findNode(tree, (node) => node.props?.["aria-describedby"] === "vod-priority-hint").props;
  assert.equal(priority.required, true); assert.equal(priority.min, 0); assert.equal(priority.max, 10000); assert.equal(priority.step, 1);
  for (const [value, originOnly, valid] of [
    ["https://example.com/api", false, true], ["http://example.com", true, true],
    ["ftp://example.com", false, false], ["https://user:pass@example.com", false, false],
    ["https://example.com/api?key=value", false, false], ["https://example.com/#a", false, false],
    ["https://example.com/api", true, false],
  ]) {
    let message;
    validateSourceUrl({ value, setCustomValidity: (next) => { message = next; } }, originOnly);
    assert.equal(message === "", valid, value);
  }
});

test("Phase 1.5 保留主题、明文暗号与旧版隔离，并以注册信号接通场景组件", async () => {
  const read = (file) => fs.readFile(path.join(ROOT, "src/client", file), "utf8");
  const app = await read("App.tsx");
  assert.match(app, /<AmbientCanvas\s*\/>/);
  assert.doesNotMatch(app, /@legacy\/features\/scene-effects/);
  const canvas = await read("components/layout/AmbientCanvas.tsx");
  assert.match(canvas, /id="ambientCanvas"/);
  assert.match(canvas, /chatOpen, playbackPhase, mediaPlayer: registeredMediaPlayer/);
  const player = await read("stores/player.ts");
  assert.match(player, /registeredMediaPlayer\.value = el/);
  assert.match(player, /handleMediaPause\(\)[\s\S]*?playbackPhase\.value = "ready"/);
  assert.match(player, /handlePlaybackEnded\(\)[\s\S]*?playbackPhase\.value = "ready"/);
  assert.match(await read("components/layout/MascotButton.tsx"), /汪老师陪你看/);
  const login = await read("components/auth/LoginView.tsx");
  assert.match(login, /type="text"/);
  assert.doesNotMatch(login, /type="password"/);
  const css = await read("styles/views.css");
  assert.match(css, /prefers-reduced-motion: no-preference/);
  assert.match(css, /\.mascot-chat-portrait\.is-speaking \.mascot-chat-soundwave i/);
  const files = await fs.readdir(path.join(ROOT, "src/client"), { recursive: true });
  const code = (await Promise.all(files.filter((file) => /\.(tsx?|css|html)$/.test(file)).map(read))).join("\n");
  for (const theme of ["SANCTUARY", "黎明换来什么", "發發的放映室", "素龙", "胖宝", "正在播放 · 胖宝陪看中"]) assert.ok(code.includes(theme), theme);
  assert.doesNotMatch(code, /@legacy\/features\/scene-effects\.js|window\.confirm\s*\(/);
});
