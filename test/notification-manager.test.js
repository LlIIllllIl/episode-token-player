"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const ANNOUNCEMENT = { id: "release-1", title: "播放器更新", summary: "新增通知", items: ["通知"], publishedAt: 100 };
const PUBLIC_KEY = Buffer.from("046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5", "hex").toString("base64url");
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function memoryStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
function environment(options = {}) {
  const calls = [];
  const notifications = [];
  const listeners = new Map();
  let nativeSubscription = options.subscription || null;
  function FakeNotification(title, settings) {
    calls.push(["constructor", title, settings]);
    if (options.constructorThrows) throw new TypeError("Mobile constructors not supported");
    Object.assign(this, settings, { title, closed: false });
    this.close = () => { this.closed = true; this.onclose?.(); };
    notifications.push(this);
  }
  FakeNotification.permission = options.permission || "granted";
  FakeNotification.requestPermission = () => {
    calls.push(["permission"]);
    return options.requestPermission ? options.requestPermission() : Promise.resolve(FakeNotification.permission);
  };
  const registration = {
    active: {
      state: "activated",
      postMessage(message, ports) {
        if (message.type === "episode-player:notification-preference") calls.push(["preference", message.enabled]);
        else calls.push(["worker-message", message.type, message.tag]);
        queueMicrotask(() => ports?.[0]?.postMessage({ ok: true, seen: options.workerSeen === true }));
      },
    },
    async showNotification(title, settings) {
      calls.push(["show", title, settings]);
      if (options.show) await options.show();
      const notification = { ...settings, title, closed: false, close() { this.closed = true; } };
      notifications.push(notification);
    },
    async getNotifications(filter = {}) {
      return notifications.filter((item) => !item.closed && (!filter.tag || item.tag === filter.tag));
    },
    pushManager: {
      async getSubscription() { calls.push(["getSubscription"]); return nativeSubscription; },
      async subscribe(settings) {
        calls.push(["subscribe", settings]);
        if (options.subscribe) return options.subscribe();
        nativeSubscription = makeSubscription();
        return nativeSubscription;
      },
    },
  };
  function makeSubscription() {
    return {
      endpoint: "https://fcm.googleapis.com/fcm/send/fake-client-test",
      toJSON() { return { endpoint: this.endpoint, keys: { p256dh: PUBLIC_KEY, auth: "fake-for-api-only" } }; },
      async unsubscribe() { calls.push(["unsubscribe"]); nativeSubscription = null; return true; },
    };
  }
  class FakeMessageChannel {
    constructor() {
      this.port1 = { onmessage: null, close() {} };
      this.port2 = { postMessage: (data) => this.port1.onmessage?.({ data }), close() {} };
    }
  }
  const win = {
    Notification: FakeNotification,
    PushManager: function PushManager() {},
    MessageChannel: FakeMessageChannel,
    navigator: {
      userActivation: { isActive: true },
      serviceWorker: {
        register(url, settings) { calls.push(["register", url, settings]); return options.register ? options.register() : Promise.resolve(registration); },
        async getRegistration() { calls.push(["getRegistration"]); return registration; },
      },
    },
    isSecureContext: options.secure !== false,
    localStorage: options.storage || memoryStorage(),
    setTimeout, clearTimeout,
    atob: (value) => Buffer.from(value, "base64").toString("binary"),
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: (name) => listeners.delete(name),
    focus: () => calls.push(["focus"]),
    location: { origin: "https://player.example", pathname: "/", assign: (url) => calls.push(["navigate", url]) },
  };
  const doc = { hidden: true, visibilityState: "hidden" };
  const apiRequest = async (path, settings = {}) => {
    calls.push(["api", path, settings]);
    if (options.apiRequest) return options.apiRequest(path, settings);
    if (path.endsWith("/config")) return { ok: true, enabled: true, publicKey: PUBLIC_KEY };
    return { ok: true, id: "fake-id", removed: true };
  };
  return { win, doc, calls, notifications, registration, listeners, apiRequest, makeSubscription };
}
async function managerFor(env, options = {}) {
  const { createNotificationManager } = await import("../public/assets/js/features/notification-manager.js");
  return createNotificationManager({ windowRef: env.win, documentRef: env.doc, apiRequest: env.apiRequest, ...options });
}

test("notification construction and ordinary page events never request permission", async () => {
  const env = environment({ permission: "default" });
  const manager = await managerFor(env);
  assert.deepEqual(env.calls, []);
  assert.equal((await manager.notifyAnnouncement(ANNOUNCEMENT)).shown, false);
  assert.equal((await manager.enable()).reason, "user-gesture-required");
  env.win.navigator.userActivation.isActive = false;
  assert.equal((await manager.enable({ userGesture: true })).reason, "user-gesture-required");
  assert.deepEqual(env.calls, []);
  await manager.destroy();
});

test("permission is requested synchronously in the direct user activation callback", async () => {
  const env = environment({ permission: "default", requestPermission: () => {
    env.win.Notification.permission = "granted";
    return Promise.resolve("granted");
  } });
  const manager = await managerFor(env);
  const enabled = manager.enable({ userGesture: true });
  assert.equal(env.calls[0][0], "permission");
  assert.equal((await enabled).enabled, true);
  assert.ok(env.calls.some(([method, url, settings]) => method === "register" && url === "/notification-sw.js" && settings.scope === "/"));
  await manager.destroy();
});

test("secure-context, unsupported, denied, dismissed and rejected permission paths degrade safely", async () => {
  for (const scenario of [
    { options: { secure: false }, reason: "insecure-context" },
    { missing: true, reason: "unsupported" },
    { options: { permission: "denied" }, reason: "denied" },
    { options: { permission: "default", requestPermission: () => Promise.resolve("default") }, reason: "permission-dismissed" },
    { options: { permission: "default", requestPermission: () => Promise.reject(new Error("fake permission rejection")) }, reason: "permission-failed" },
    { options: { permission: "default", requestPermission: () => { throw new Error("fake permission throw"); } }, reason: "permission-failed" },
  ]) {
    const env = environment(scenario.options);
    if (scenario.missing) delete env.win.Notification;
    const manager = await managerFor(env, { onStatus: () => Promise.reject(new Error("fake UI failure")) });
    const state = await manager.enable({ userGesture: true });
    assert.equal(state.reason, scenario.reason);
    assert.equal(state.enabled, false);
    assert.equal(env.calls.some(([method]) => method === "register" || method === "show"), false);
    await manager.destroy();
  }
  await tick();
});

test("SW notifications are preferred on mobile; playback completion is background-only and deduplicated", async () => {
  const env = environment({ constructorThrows: true });
  const manager = await managerFor(env);
  await manager.enable({ userGesture: true });
  const input = { id: "episode-session-1", dramaName: "示例剧", episodeTitle: "第一集", url: "https://evil.example/" };
  env.doc.hidden = false; env.doc.visibilityState = "visible";
  assert.equal((await manager.notifyPlaybackComplete(input)).reason, "foreground");
  env.doc.hidden = true;
  const first = manager.notifyPlaybackComplete(input);
  assert.equal(manager.notifyPlaybackComplete(input), first);
  assert.deepEqual(await first, { shown: true, channel: "service-worker" });
  assert.equal((await manager.notifyPlaybackComplete(input)).reason, "duplicate");
  assert.equal(env.calls.filter(([method]) => method === "show").length, 1);
  assert.equal(env.calls.some(([method]) => method === "constructor"), false);
  assert.deepEqual(env.notifications[0].data, { url: "/" });
  await manager.destroy();
});

test("announcement versions deduplicate across reloads and storage failures fall back to memory", async () => {
  const storage = memoryStorage();
  const env = environment({ storage });
  const manager = await managerFor(env);
  await manager.enable({ userGesture: true });
  assert.equal((await manager.notifyAnnouncement(ANNOUNCEMENT)).shown, true);
  assert.equal((await manager.notifyAnnouncement(ANNOUNCEMENT)).reason, "duplicate");
  await manager.destroy();
  const reloaded = await managerFor(environment({ storage }));
  await reloaded.enable({ userGesture: true });
  assert.equal((await reloaded.notifyAnnouncement(ANNOUNCEMENT)).reason, "duplicate");
  assert.equal((await reloaded.notifyAnnouncement({ ...ANNOUNCEMENT, summary: "changed" })).shown, true);
  await reloaded.destroy();
  const broken = await managerFor(environment({ storage: {
    getItem() { throw new Error("private browsing"); }, setItem() { throw new Error("private browsing"); },
  } }));
  await broken.enable({ userGesture: true });
  assert.equal((await broken.notifyAnnouncement(ANNOUNCEMENT)).shown, true);
  assert.equal((await broken.notifyAnnouncement(ANNOUNCEMENT)).reason, "duplicate");
  await broken.destroy();
});

test("page announcement checks persistent SW push history before showing", async () => {
  const env = environment({ workerSeen: true });
  const manager = await managerFor(env);
  await manager.enable({ userGesture: true });
  assert.equal((await manager.notifyAnnouncement(ANNOUNCEMENT)).reason, "duplicate");
  assert.equal(env.calls.some(([method]) => method === "show"), false);
  await manager.destroy();
});

test("service-worker rejection falls back to desktop; both failure paths are handled", async () => {
  for (const constructorThrows of [false, true]) {
    const env = environment({ constructorThrows, show: () => Promise.reject(new Error("fake SW rejection")) });
    const manager = await managerFor(env);
    await manager.enable({ userGesture: true });
    const result = await manager.notifyAnnouncement(ANNOUNCEMENT);
    assert.equal(result.shown, !constructorThrows);
    assert.equal(env.calls.filter(([method]) => method === "constructor").length, 1);
    if (!constructorThrows) {
      env.notifications[0].onclick();
      assert.ok(env.calls.some(([method]) => method === "focus"));
    }
    await manager.destroy();
  }
  const env = environment({ register: () => Promise.reject(new Error("registration rejected")) });
  const manager = await managerFor(env);
  await manager.enable({ userGesture: true });
  assert.equal((await manager.notifyAnnouncement(ANNOUNCEMENT)).channel, "page");
  await manager.destroy();
});

test("logout invalidates a late permission response without registering or showing", async () => {
  const wait = deferred();
  const env = environment({ permission: "default", requestPermission: () => wait.promise });
  const manager = await managerFor(env);
  const enable = manager.enable({ userGesture: true });
  await manager.logout();
  env.win.Notification.permission = "granted";
  wait.resolve("granted");
  await enable;
  assert.equal(manager.getState().enabled, false);
  assert.equal(env.calls.some(([method]) => method === "register" || method === "show"), false);
  await manager.destroy();
});

test("disable closes an already-started SW notification when its promise resolves late", async () => {
  const wait = deferred();
  const env = environment({ show: () => wait.promise });
  const manager = await managerFor(env);
  await manager.enable({ userGesture: true });
  const notification = manager.notifyAnnouncement(ANNOUNCEMENT);
  await tick();
  await manager.disable();
  wait.resolve();
  assert.equal((await notification).shown, false);
  await tick();
  assert.equal(env.notifications[0].closed, true);
  assert.equal(env.calls.some(([method]) => method === "constructor"), false);
  await manager.destroy();
});

test("nonsettling SW promises time out without launching a duplicate desktop notification", async () => {
  const wait = deferred();
  const env = environment({ show: () => wait.promise });
  const manager = await managerFor(env, { operationTimeoutMs: 5 });
  await manager.enable({ userGesture: true });
  assert.equal((await manager.notifyAnnouncement(ANNOUNCEMENT)).shown, false);
  wait.resolve();
  await tick();
  assert.equal(env.notifications[0].closed, true);
  assert.equal(env.calls.some(([method]) => method === "constructor"), false);
  await manager.destroy();
});

test("waiting service worker activation is observed and listeners are removed", async () => {
  const env = environment();
  const listeners = new Set();
  const worker = {
    state: "installing", addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn),
  };
  env.registration.installing = worker;
  env.registration.active = null;
  const manager = await managerFor(env);
  const enable = manager.enable({ userGesture: true });
  await tick();
  assert.equal(listeners.size, 1);
  worker.state = "activated";
  for (const fn of listeners) fn();
  assert.equal((await enable).enabled, true);
  assert.equal(listeners.size, 0);
  await manager.destroy();
});

test("Web Push is separate from page notifications and stays off when server config is missing", async () => {
  const env = environment({ apiRequest: async () => ({ ok: true, enabled: false, publicKey: "" }) });
  const manager = await managerFor(env);
  const result = await manager.enable({ userGesture: true, webPush: true });
  assert.equal(result.enabled, true);
  assert.equal(result.webPushEnabled, false);
  assert.equal(result.reason, "push-unconfigured");
  assert.equal(env.calls.some(([method]) => method === "subscribe"), false);
  assert.equal((await manager.notifyAnnouncement(ANNOUNCEMENT)).shown, true);
  await manager.destroy();
});

test("Web Push subscribes only on explicit opt-in and logout removes server/browser subscriptions", async () => {
  const env = environment();
  const manager = await managerFor(env);
  await manager.enable({ userGesture: true });
  assert.equal(env.calls.some(([method]) => method === "api"), false);
  assert.equal((await manager.enable({ userGesture: true, webPush: true })).webPushEnabled, true);
  const put = env.calls.find(([method, , settings]) => method === "api" && settings.method === "PUT");
  assert.equal(put[1], "/api/notifications/subscription");
  assert.equal(put[2].body.endpoint, "https://fcm.googleapis.com/fcm/send/fake-client-test");
  assert.ok(env.calls.some(([method, value]) => method === "preference" && value === true));
  const result = await manager.logout();
  assert.equal(result.enabled, false);
  assert.equal(result.webPushEnabled, false);
  assert.equal(result.reason, "disabled");
  assert.ok(env.calls.some(([method, value]) => method === "preference" && value === false));
  assert.ok(env.calls.some(([method, , settings]) => method === "api" && settings.method === "DELETE" && settings.keepalive === true));
  assert.ok(env.calls.some(([method]) => method === "unsubscribe"));
  await manager.destroy();
});

test("Web Push rejection degrades to page notifications without leaving a live subscription", async () => {
  const env = environment({ apiRequest: async (path, settings) => {
    if (path.endsWith("/config")) return { enabled: true, publicKey: PUBLIC_KEY };
    if (settings.method === "PUT") throw new Error("fake API rejected subscription");
    return { ok: true };
  } });
  const manager = await managerFor(env);
  const result = await manager.enable({ userGesture: true, webPush: true });
  assert.equal(result.enabled, true);
  assert.equal(result.webPushEnabled, false);
  assert.equal(result.reason, "push-failed");
  assert.ok(env.calls.some(([method]) => method === "unsubscribe"));
  await manager.destroy();
});

test("a native push subscription that arrives after logout is unsubscribed rather than saved", async () => {
  const wait = deferred();
  const env = environment({ subscribe: () => wait.promise });
  const manager = await managerFor(env);
  const enable = manager.enable({ userGesture: true, webPush: true });
  await tick();
  await manager.logout();
  wait.resolve(env.makeSubscription());
  await enable;
  await tick();
  assert.ok(env.calls.some(([method]) => method === "unsubscribe"));
  assert.equal(env.calls.some(([method, , settings]) => method === "api" && settings.method === "PUT"), false);
  assert.equal(manager.getState().enabled, false);
  await manager.destroy();
});

test("a push subscription that resolves after timeout is cleaned without enabling Web Push", async () => {
  const wait = deferred();
  const env = environment({ subscribe: () => wait.promise });
  const manager = await managerFor(env, { operationTimeoutMs: 5 });
  assert.equal((await manager.enable({ userGesture: true, webPush: true })).reason, "push-failed");
  wait.resolve(env.makeSubscription());
  await tick();
  assert.ok(env.calls.some(([method]) => method === "unsubscribe"));
  assert.equal(manager.getState().webPushEnabled, false);
  await manager.destroy();
});

test("late subscription saves are followed by deletion after logout", async () => {
  const wait = deferred();
  const env = environment({ apiRequest: async (path, settings) => {
    if (path.endsWith("/config")) return { enabled: true, publicKey: PUBLIC_KEY };
    if (settings.method === "PUT") return wait.promise;
    return { ok: true };
  } });
  const manager = await managerFor(env);
  const enable = manager.enable({ userGesture: true, webPush: true });
  await tick();
  const logout = manager.logout();
  assert.equal(env.calls.some(([method, , settings]) => method === "api" && settings.method === "DELETE"), true);
  await logout;
  wait.resolve({ ok: true });
  await enable;
  await tick();
  assert.ok(env.calls.filter(([method, , settings]) => method === "api" && settings.method === "DELETE").length >= 2);
  assert.equal(manager.getState().enabled, false);
  await manager.destroy();
});

test("pagehide cancels local work but preserves an explicitly opted-in background push subscription", async () => {
  const env = environment();
  const manager = await managerFor(env);
  await manager.enable({ userGesture: true, webPush: true });
  env.listeners.get("pagehide")();
  assert.equal((await manager.notifyPlaybackComplete({ id: "old" })).shown, false);
  assert.equal(env.calls.some(([method]) => method === "unsubscribe"), false);
  assert.equal(env.calls.some(([method, value]) => method === "preference" && value === false), false);
  await manager.destroy();
  assert.equal(env.listeners.size, 0);
});
