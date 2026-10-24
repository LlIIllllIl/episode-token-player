"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const SOURCE = fs.readFileSync(path.join(__dirname, "../public/notification-sw.js"), "utf8");
const { announcementPayload } = require("../src/server/services/notification-service");
const PAYLOAD = announcementPayload({ id: "release-1", title: "更新", summary: "新增通知", publishedAt: 1 });
const tick = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise((yes) => { resolve = yes; });
  return { promise, resolve };
}
function harness(options = {}) {
  const handlers = new Map();
  const cache = options.cache || new Map();
  const calls = [];
  const notifications = [];
  const self = {
    location: { origin: "https://player.example" },
    addEventListener: (name, fn) => handlers.set(name, fn),
    async skipWaiting() { calls.push(["skipWaiting"]); },
    clients: {
      async claim() { calls.push(["claim"]); },
      async matchAll() { return options.clients || []; },
      async openWindow(url) { calls.push(["open", url]); },
    },
    registration: {
      async getNotifications(filter = {}) { return notifications.filter((item) => !item.closed && (!filter.tag || item.tag === filter.tag)); },
      async showNotification(title, settings) {
        calls.push(["show", title, settings]);
        if (options.show) await options.show();
        notifications.push({ ...settings, closed: false, close() { this.closed = true; } });
      },
    },
  };
  vm.runInNewContext(SOURCE, {
    self, URL, Response,
    caches: { async open() {
      if (options.failCache) throw new Error("Cache unavailable");
      return {
        async match(key) { const value = cache.get(key); return value ? new Response(value) : undefined; },
        async put(key, response) { cache.set(key, await response.text()); },
      };
    } },
  });
  function dispatch(type, properties = {}) {
    const tasks = [];
    handlers.get(type)({ ...properties, waitUntil: (task) => tasks.push(task) });
    return Promise.all(tasks);
  }
  async function preference(enabled, origin = "https://player.example/") {
    let reply;
    await dispatch("message", {
      source: { url: origin }, data: { type: "episode-player:notification-preference", enabled },
      ports: [{ postMessage: (value) => { reply = value; } }],
    });
    return reply;
  }
  return {
    handlers, cache, calls, notifications, dispatch, preference,
    push: (payload = PAYLOAD) => dispatch("push", { data: { json: () => payload } }),
  };
}

test("notification service worker installs without fetch interception or remote traffic", async () => {
  const worker = harness();
  assert.equal(worker.handlers.has("fetch"), false);
  await worker.dispatch("install");
  await worker.dispatch("activate");
  assert.deepEqual(worker.calls, [["skipWaiting"], ["claim"]]);
});

test("push requires persisted explicit opt-in and deduplicates across worker restarts", async () => {
  const worker = harness();
  await worker.push();
  assert.equal(worker.calls.length, 0);
  assert.equal((await worker.preference(true)).ok, true);
  await Promise.all([worker.push(), worker.push()]);
  assert.equal(worker.calls.filter(([method]) => method === "show").length, 1);
  assert.equal(worker.calls[0][2].data.url, "/");
  assert.equal(worker.calls[0][2].renotify, false);
  const restarted = harness({ cache: worker.cache });
  await restarted.push();
  assert.equal(restarted.calls.length, 0);
  const update = announcementPayload({ id: "release-1", title: "更新", summary: "another", publishedAt: 2 });
  await restarted.push(update);
  assert.equal(restarted.calls.length, 1);
});

test("page-shown announcement history prevents a later push from notifying again", async () => {
  const worker = harness();
  await worker.preference(true);
  let reply;
  const message = (type) => worker.dispatch("message", {
    source: { url: "https://player.example/" }, data: { type, tag: PAYLOAD.tag },
    ports: [{ postMessage: (value) => { reply = value; } }],
  });
  await message("episode-player:notification-seen");
  assert.equal(reply.seen, false);
  await message("episode-player:notification-remember");
  await message("episode-player:notification-seen");
  assert.equal(reply.seen, true);
  await worker.push();
  assert.equal(worker.calls.length, 0);
});

test("push rejects malformed payloads and untrusted preference messages", async () => {
  const worker = harness();
  assert.equal(await worker.preference(true, "https://evil.example/"), undefined);
  await worker.push();
  assert.equal(worker.calls.length, 0);
  await worker.preference(true);
  for (const payload of [null, {}, { ...PAYLOAD, tag: "arbitrary" }, { ...PAYLOAD, title: "x".repeat(121) },
    { ...PAYLOAD, body: "x".repeat(501) }, { ...PAYLOAD, type: "navigate" }]) await worker.push(payload);
  await worker.dispatch("push", { data: { json() { throw new Error("invalid json"); } } });
  assert.equal(worker.calls.length, 0);
});

test("notification clicks ignore payload URLs and open only the fixed same-origin home", async () => {
  const worker = harness({ clients: [
    { url: "https://evil.example/", focus: () => { throw new Error("must not focus cross-origin"); } },
    { url: "https://player.example/?redirect=https://evil.example", focus: () => { throw new Error("must not focus query target"); } },
  ] });
  let closed = false;
  await worker.dispatch("notificationclick", { notification: {
    data: { url: "javascript:alert(1)" }, close: () => { closed = true; },
  } });
  assert.equal(closed, true);
  assert.deepEqual(worker.calls, [["open", "https://player.example/"]]);
  let focused = 0;
  const existing = harness({ clients: [{ url: "https://player.example/", async focus() { focused += 1; } }] });
  await existing.dispatch("notificationclick", { notification: { data: { url: "https://evil.example" }, close() {} } });
  assert.equal(focused, 1);
  assert.equal(existing.calls.length, 0);
});

test("disabling cancels an old push and closes a late notification", async () => {
  const wait = deferred();
  const worker = harness({ show: () => wait.promise });
  await worker.preference(true);
  const pending = worker.push();
  await tick();
  const disable = worker.preference(false);
  wait.resolve();
  await Promise.all([pending, disable]);
  assert.equal(worker.notifications[0].closed, true);
  await worker.push();
  assert.equal(worker.calls.filter(([method]) => method === "show").length, 1);
  const restarted = harness({ cache: worker.cache });
  await restarted.push();
  assert.equal(restarted.calls.length, 0);
});

test("cache or showNotification rejection is handled and does not poison future push events", async () => {
  const broken = harness({ failCache: true });
  assert.equal((await broken.preference(true)).ok, false);
  await broken.push();
  assert.equal(broken.calls.length, 0);
  let reject = true;
  const worker = harness({ show: async () => { if (reject) throw new Error("permission revoked"); } });
  await worker.preference(true);
  await worker.push();
  reject = false;
  await worker.push();
  assert.equal(worker.calls.filter(([method]) => method === "show").length, 2);
  assert.equal(worker.notifications.length, 1);
});

test("notification history is bounded and retains only validated announcement tags", async () => {
  const worker = harness();
  await worker.preference(true);
  for (let index = 0; index < 70; index += 1) {
    await worker.push(announcementPayload({ id: `release-${index}`, title: "更新", summary: "test" }));
  }
  const state = JSON.parse([...worker.cache.values()][0]);
  assert.equal(state.seen.length, 64);
  assert.equal(state.enabled, true);
});
