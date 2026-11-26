"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const vm = require("node:vm");
const { Readable } = require("node:stream");
const { signal, effect, computed, batch } = require("@preact/signals");
const { sendJson } = require("../src/server/http/response");
const { createApiHandler } = require("../src/server/http/api-handler");

const ROOT = path.resolve(__dirname, "..");
const TOKEN = "phase4-token";

async function loadClient(file, names, bindings = {}) {
  const { transformWithOxc } = await import("vite");
  const source = await fsp.readFile(path.join(ROOT, "src/client", file), "utf8");
  const { code } = await transformWithOxc(source, file, { jsx: { runtime: "automatic", importSource: "preact" } });
  const executable = code
    .replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/\bexport (?=(?:async )?(?:function|const|class))/g, "");
  const context = vm.createContext({ signal, effect, computed, batch, console, URL, URLSearchParams, AbortController, ...bindings });
  vm.runInContext(`${executable}\nglobalThis.result = { ${names.join(", ")} };`, context, { filename: file });
  return context.result;
}

function invokeHandler(handler, url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = Readable.from(options.body ? [options.body] : []);
    req.url = url;
    req.method = options.method || "GET";
    req.headers = Object.fromEntries(new Headers({
      authorization: `Bearer ${encodeURIComponent(TOKEN)}`,
      ...options.headers,
    }));
    req.socket = { remoteAddress: "198.51.100.40" };
    const headers = new Headers();
    let statusCode = 200;
    const chunks = [];
    const res = {
      setHeader(name, value) { headers.set(name, value); },
      writeHead(code, nextHeaders = {}) {
        statusCode = code;
        for (const [key, value] of Object.entries(nextHeaders)) {
          headers.set(key, value);
        }
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const body = Buffer.concat(chunks).toString("utf8");
        resolve({
          status: statusCode,
          headers,
          body,
          json: () => JSON.parse(body),
        });
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test("Phase 4 sendJson 输出安全响应头并禁止嗅探与缓存", () => {
  let code = 0;
  let headers = {};
  let body = "";
  sendJson({
    writeHead(status, next) { code = status; headers = next; },
    end(payload) { body = payload; },
  }, 200, { ok: true });

  assert.equal(code, 200);
  assert.equal(headers["content-type"], "application/json; charset=utf-8");
  assert.equal(headers["cache-control"], "no-store");
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.deepEqual(JSON.parse(body), { ok: true });
});

test("Phase 4 后端校验 DELETE 路径参数编码与边界，并限制过长搜索词", async () => {
  const calls = [];
  const handler = createApiHandler({
    config: { playerToken: TOKEN },
    recentPlayStore: { async remove(id) { calls.push(["recent", id]); return true; } },
    watchlistStore: { async remove(id) { calls.push(["watchlist", id]); return true; } },
    vodSourceManager: { async removeSource(id) { calls.push(["vod", id]); return true; } },
    announcementStore: { async getCurrent() { return null; } },
    catalogService: { async search(kw) { calls.push(["search", kw]); return { results: [] }; } },
  });

  const valid = await invokeHandler(handler, "/api/watchlist/%E6%B5%8B%E8%AF%95id", { method: "DELETE" });
  assert.equal(valid.status, 200);
  assert.deepEqual(calls.at(-1), ["watchlist", "测试id"]);

  for (const badPath of [
    "/api/watchlist/",
    "/api/recent-plays/",
    "/api/vod-sources/",
    "/api/watchlist/%E0%A4%A",
    "/api/vod-sources/foo%2Fbar",
    "/api/recent-plays/%00bad",
  ]) {
    const res = await invokeHandler(handler, badPath, { method: "DELETE" });
    assert.equal(res.status, 400, badPath);
    assert.equal(res.json().message, "资源标识无效", badPath);
  }

  const tooLong = "爱".repeat(101);
  const longRes = await invokeHandler(handler, `/api/search?wd=${encodeURIComponent(tooLong)}`);
  assert.equal(longRes.status, 400);
  assert.match(longRes.json().message, /100 字以内/);
  assert.equal(calls.some(([name]) => name === "search"), false);
});

test("Phase 4 boot() 仅在 401 清除令牌，在 429 与网络异常保留令牌并在 LoginView 回填重试", async () => {
  async function loadAuth(apiRequest) {
    let cleared = 0;
    const token = signal("中文暗号");
    const authSessionSerial = signal(1);
    const store = await loadClient("stores/auth.ts", [
      "authStatus", "loginMessage", "boot", "token", "authSessionSerial",
    ], {
      token,
      authSessionSerial,
      clearToken() { cleared++; },
      saveToken() {},
      clearPlaybackCache() {},
      bumpAuthSessionSerial() { return ++authSessionSerial.value; },
      apiRequest,
      restoreSavedPlayback() {},
      routeToCurrentHash() {},
      openSearchPage() {},
      setRoute() {},
      resetPlayer() {},
      resetLibrary() {},
      clearSearchResults() {},
      resetVodSources() {},
      resetChat() {},
      normalizeUpdateAnnouncement: () => null,
      hasSeenUpdateAnnouncement: () => false,
      createUpdateAnnouncementCookie: () => "",
    });
    return { ...store, getCleared: () => cleared };
  }

  // 401 -> 清除 token 并提示失效
  const unauthorized = await loadAuth(async () => {
    const err = new Error("暗号错误，请重试");
    err.statusCode = 401;
    throw err;
  });
  await unauthorized.boot();
  assert.equal(unauthorized.authStatus.value, "guest");
  assert.equal(unauthorized.token.value, "");
  assert.equal(unauthorized.getCleared(), 1);
  assert.match(unauthorized.loginMessage.value.text, /失效/);

  // 429 -> 保留 token，允许等待后一键重试
  const limited = await loadAuth(async () => {
    const err = new Error("尝试次数过多，请稍后再试");
    err.statusCode = 429;
    throw err;
  });
  await limited.boot();
  assert.equal(limited.authStatus.value, "guest");
  assert.equal(limited.token.value, "中文暗号");
  assert.equal(limited.getCleared(), 0);
  assert.match(limited.loginMessage.value.text, /尝试次数过多/);

  // 断网 / 503 -> 保留 token
  const offline = await loadAuth(async () => {
    const err = new Error("网络连接失败");
    err.statusCode = 503;
    throw err;
  });
  await offline.boot();
  assert.equal(offline.authStatus.value, "guest");
  assert.equal(offline.token.value, "中文暗号");
  assert.equal(offline.getCleared(), 0);
  assert.match(offline.loginMessage.value.text, /网络连接失败/);

  // LoginView 回填保留的中文暗号且保持明文 type="text"
  const jsx = (type, props) => ({ type, props });
  const { LoginView } = await loadClient("components/auth/LoginView.tsx", ["LoginView"], {
    _jsx: jsx,
    _jsxs: jsx,
    useState: (init) => [typeof init === "function" ? init() : init, () => {}],
    token: limited.token,
    login() {},
    loginMessage: limited.loginMessage,
    loginSubmitting: signal(false),
  });
  const tree = LoginView();
  const findInput = (node) => {
    if (!node || typeof node !== "object") return null;
    if (node.type === "input") return node;
    for (const child of [node.props?.children].flat(Infinity)) {
      const hit = findInput(child);
      if (hit) return hit;
    }
    return null;
  };
  const input = findInput(tree);
  assert.equal(input.props.type, "text");
  assert.equal(input.props.autoComplete, "off");
  assert.equal(input.props.value, "中文暗号");
});

test("Phase 4 vodSources 在退出登录后忽略迟到的保存与删除响应", async () => {
  let resolveSave;
  let resolveDelete;
  let toasts = 0;
  const authSessionSerial = signal(1);
  const store = await loadClient("stores/vodSources.ts", [
    "vodSources", "vodSaving", "vodRemovingId", "saveVodSource", "removeVodSource", "resetVodSources",
  ], {
    authSessionSerial,
    confirmAction: async () => true,
    showToast() { toasts++; },
    apiRequest: (url, options = {}) => {
      if (options.method === "PUT") return new Promise((resolve) => { resolveSave = resolve; });
      if (options.method === "DELETE") return new Promise((resolve) => { resolveDelete = resolve; });
      return Promise.resolve({ items: [] });
    },
  });

  const payload = {
    sourceId: "dytt", name: "电影天堂", apiBaseUrl: "https://example.com/api",
    enabled: true, priority: 10, publicSearchEnabled: false, publicSearchOrigin: "",
  };
  const savingPromise = store.saveVodSource(payload);
  authSessionSerial.value += 1;
  store.resetVodSources();
  resolveSave({ item: payload });
  assert.equal(await savingPromise, false);
  assert.equal(store.vodSources.value.length, 0);
  assert.equal(toasts, 0);

  store.vodSources.value = [payload];
  const deletingPromise = store.removeVodSource(payload);
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
  assert.equal(typeof resolveDelete, "function");
  authSessionSerial.value += 1;
  store.resetVodSources();
  resolveDelete({ ok: true });
  await deletingPromise;
  assert.equal(toasts, 0);
});

test("Phase 4 ErrorBoundary 捕获渲染错误并支持重试恢复", async () => {
  const jsx = (type, props) => ({ type, props });
  class Component {
    constructor(props) { this.props = props; }
    setState(partial) {
      this.state = { ...this.state, ...(typeof partial === "function" ? partial(this.state) : partial) };
    }
  }
  const { ErrorBoundary } = await loadClient("components/primitives/ErrorBoundary.tsx", ["ErrorBoundary"], {
    _jsx: jsx,
    _jsxs: jsx,
    Component,
  });

  const derived = ErrorBoundary.getDerivedStateFromError(new Error("测试异常"));
  assert.equal(derived.error.message, "测试异常");

  const instance = new ErrorBoundary({ children: "OK_CHILD" });
  assert.equal(instance.render(), "OK_CHILD");
  instance.state = derived;
  const fallback = instance.render();
  const findButton = (node, label) => {
    if (!node || typeof node !== "object") return null;
    if (node.type === "button" && [node.props?.children].flat(Infinity).join("") === label) return node;
    for (const child of [node.props?.children].flat(Infinity)) {
      const hit = findButton(child, label);
      if (hit) return hit;
    }
    return null;
  };
  const retryBtn = findButton(fallback, "重试恢复");
  assert.ok(retryBtn);
  retryBtn.props.onClick();
  assert.equal(instance.state.error, null);
  assert.equal(instance.render(), "OK_CHILD");
});

test("Phase 4 全局护栏：零原生弹窗、明文中文暗号、林俊杰/汪苏泷元素完整且无残留杂项", async () => {
  assert.equal(fs.existsSync(path.join(ROOT, ".deja")), false, ".deja 杂项目录必须保持清理");

  const indexHtml = await fsp.readFile(path.join(ROOT, "src/client/index.html"), "utf8");
  for (const font of ["Caveat", "Patrick+Hand", "Permanent+Marker", "ZCOOL+KuaiLe"]) {
    assert.ok(indexHtml.includes(font), `index.html 必须保留字体 ${font}`);
  }

  const login = await fsp.readFile(path.join(ROOT, "src/client/components/auth/LoginView.tsx"), "utf8");
  assert.match(login, /type="text"/);
  assert.doesNotMatch(login, /type="password"/);

  const files = await fsp.readdir(path.join(ROOT, "src/client"), { recursive: true });
  const contents = await Promise.all(
    files
      .filter((file) => /\.(tsx?|css|html)$/.test(file))
      .map((file) => fsp.readFile(path.join(ROOT, "src/client", file), "utf8")),
  );
  const combined = contents.join("\n");

  for (const theme of [
    "SANCTUARY",
    "忙忙碌碌寻宝藏",
    "黎明换来什么",
    "發發的放映室",
    "素龙",
    "胖宝",
    "正在播放 · 胖宝陪看中",
    "汪老师陪你看",
  ]) {
    assert.ok(combined.includes(theme), `缺少主题要素：${theme}`);
  }

  assert.doesNotMatch(combined, /window\.(?:confirm|alert)\s*\(/);
});

test("Phase 4 UI 视觉回归：分页跳过缺失页自动插入省略号，BottomSheet 切换 body modal 类避免 iframe 穿模", async () => {
  const jsx = (type, props) => ({ type, props });
  const { buildPageEntries } = await loadClient("components/search/SearchView.tsx", ["buildPageEntries"], {
    _jsx: jsx,
    _jsxs: jsx,
  });

  const sparse = buildPageEntries([
    { page: 1, url: "/p1" },
    { page: 2, url: "/p2" },
    { page: 3, url: "/p3" },
    { page: 11, url: "/p11" },
  ], 1, 11);
  assert.deepEqual(JSON.parse(JSON.stringify(sparse)), [
    { page: 1, url: "/p1" },
    { page: 2, url: "/p2" },
    { page: 3, url: "/p3" },
    { ellipsis: "3-11" },
    { page: 11, url: "/p11" },
  ]);

  const classSet = new Set();
  const effects = [];
  let refIdx = 0;
  const refs = [];
  const doc = {
    activeElement: null,
    body: {
      style: { overflow: "" },
      classList: {
        add: (c) => classSet.add(c),
        remove: (c) => classSet.delete(c),
      },
    },
  };
  const win = {
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
  };
  const { BottomSheet } = await loadClient("components/primitives/BottomSheet.tsx", ["BottomSheet"], {
    _jsx: jsx,
    _jsxs: jsx,
    useId: () => "id",
    useRef: (init) => (refs[refIdx++] ||= { current: init }),
    useState: (init) => [init, () => {}],
    useEffect: (fn) => effects.push(fn),
    window: win,
    document: doc,
    HTMLElement: class {},
  });

  BottomSheet({ open: true, title: "选集", onClose() {}, children: "x" });
  const cleanup = effects[0]();
  assert.equal(classSet.has("has-modal-open"), true);
  cleanup();
  assert.equal(classSet.has("has-modal-open"), false);
});
