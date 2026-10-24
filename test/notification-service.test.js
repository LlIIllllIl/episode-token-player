"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { announcementPayload, createNotificationService } = require("../src/server/services/notification-service");
const { subscriptionId } = require("../src/server/services/notification-store");

// Public test vector (scalar 1 / P-256 generator), not production VAPID credentials.
const PUBLIC_KEY = Buffer.from("046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5", "hex").toString("base64url");
const CONFIG = {
  enabled: true, vapidSubject: "mailto:notifications@example.invalid", vapidPublicKey: PUBLIC_KEY,
  vapidPrivateKey: Buffer.from("0".repeat(63) + "1", "hex").toString("base64url"),
};
const ANNOUNCEMENT = { id: "release-1", title: "播放器更新", summary: "字幕和播放体验已更新", items: ["字幕"], publishedAt: 123 };
const tick = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function row(name) {
  const endpoint = `https://fcm.googleapis.com/fcm/send/notification-test-${name}`;
  return { id: subscriptionId(endpoint), endpoint, expirationTime: null,
    keys: { p256dh: PUBLIC_KEY, auth: Buffer.alloc(16, 1).toString("base64url") } };
}
function fakeStore(initial = [row("one")]) {
  const calls = [];
  const rows = new Map(initial.map((item) => [item.id, item]));
  const claims = new Map();
  const store = {
    async list() { calls.push(["list"]); return [...rows.values()]; },
    async upsert(value) {
      const id = subscriptionId(value.endpoint);
      rows.set(id, { ...value, id }); calls.push(["upsert", id]); return { id };
    },
    async remove(endpoint) {
      calls.push(["remove", endpoint]); return rows.delete(subscriptionId(endpoint));
    },
    async claimAnnouncement(id, tag) {
      calls.push(["claim", id, tag]);
      if (!rows.has(id) || claims.get(id) === tag) return false;
      claims.set(id, tag); return true;
    },
    async releaseAnnouncement(id, tag) { calls.push(["release", id, tag]); if (claims.get(id) === tag) claims.delete(id); },
  };
  return { calls, rows, store };
}

test("Web Push is explicitly disabled without complete valid config and an injected sender", async () => {
  const fake = fakeStore();
  let sends = 0;
  for (const config of [{}, { ...CONFIG, enabled: false }, { ...CONFIG, enabled: "true" },
    { ...CONFIG, vapidPrivateKey: "" }, { ...CONFIG, vapidPublicKey: "invalid" },
    { ...CONFIG, vapidSubject: "javascript:alert(1)" }, { ...CONFIG, vapidPrivateKey: "a".repeat(43) },
  ]) {
    const service = createNotificationService({ config, store: fake.store, sender: async () => { sends += 1; } });
    assert.deepEqual(service.getPublicConfig(), { enabled: false, publicKey: "" });
    assert.equal((await service.notifyAnnouncement(ANNOUNCEMENT)).reason, "unconfigured");
    await assert.rejects(service.subscribe(row("two")), (error) => error.statusCode === 503);
    await service.close();
  }
  assert.equal(createNotificationService({ config: CONFIG, store: fake.store }).getPublicConfig().enabled, false);
  assert.equal(sends, 0);
  assert.deepEqual(fake.calls, []);
});

test("public config never exposes private keys; subscriptions can be removed even when disabled", async () => {
  const fake = fakeStore();
  const service = createNotificationService({ store: fake.store, config: CONFIG, sender: async () => {} });
  assert.deepEqual(service.getPublicConfig(), { enabled: true, publicKey: PUBLIC_KEY });
  const added = await service.subscribe(row("two"));
  assert.deepEqual(Object.keys(added), ["id"]);
  const disabled = createNotificationService({ store: fake.store });
  assert.deepEqual(await disabled.unsubscribe({ endpoint: row("two").endpoint }), { removed: true });
  await service.close();
  assert.deepEqual(service.getPublicConfig(), { enabled: false, publicKey: "" });
});

test("announcement payload uses fixed safe target and aligned browser dedupe versions", async () => {
  const { announcementNotification } = await import("../public/assets/js/features/notification-manager.js");
  const payload = announcementPayload({ ...ANNOUNCEMENT, url: "https://evil.example/" });
  assert.equal(payload.url, "/");
  assert.equal(payload.type, "announcement");
  assert.deepEqual(announcementNotification(ANNOUNCEMENT), { title: payload.title, body: payload.body, tag: payload.tag });
  assert.notEqual(announcementPayload({ ...ANNOUNCEMENT, items: ["new"] }).tag, payload.tag);
  assert.notEqual(announcementPayload({ ...ANNOUNCEMENT, publishedAt: 124 }).tag, payload.tag);
  assert.equal(announcementPayload({ ...ANNOUNCEMENT, id: "bad id" }), null);
  assert.equal(announcementPayload({ ...ANNOUNCEMENT, items: ["x".repeat(5000)] }), null);
});

test("announcement sends are serial, deduplicated persistently and update-sensitive", async () => {
  const fake = fakeStore([row("one"), row("two")]);
  const sends = [];
  let active = 0;
  let maxActive = 0;
  const sender = async (subscription, payload, options) => {
    active += 1; maxActive = Math.max(maxActive, active);
    sends.push({ subscription, payload: JSON.parse(payload), options });
    await tick(); active -= 1;
    return { statusCode: 201 };
  };
  const service = createNotificationService({ store: fake.store, config: CONFIG, sender });
  assert.deepEqual(fake.calls, []);
  const results = await Promise.all([service.notifyAnnouncement(ANNOUNCEMENT), service.notifyAnnouncement(ANNOUNCEMENT)]);
  assert.equal(results[0].sent, 2);
  assert.equal(results[1].skipped, 2);
  assert.equal(maxActive, 1);
  assert.equal(sends.length, 2);
  assert.equal(sends[0].options.TTL, 60);
  assert.equal(sends[0].options.timeout, 10000);
  assert.equal(sends[0].options.contentEncoding, "aes128gcm");
  assert.equal(sends[0].options.signal, undefined); // web-push rejects unknown options.
  assert.deepEqual(sends[0].options.vapidDetails, {
    subject: CONFIG.vapidSubject, publicKey: CONFIG.vapidPublicKey, privateKey: CONFIG.vapidPrivateKey,
  });
  await service.close();
  const restarted = createNotificationService({ store: fake.store, config: CONFIG, sender });
  assert.equal((await restarted.notifyAnnouncement(ANNOUNCEMENT)).sent, 0);
  assert.equal((await restarted.notifyAnnouncement({ ...ANNOUNCEMENT, summary: "new content" })).sent, 2);
  await restarted.close();
});

test("expired subscriptions are deleted; transient and redirect failures are not followed", async () => {
  for (const statusCode of [404, 410, 503, 302]) {
    const fake = fakeStore();
    let sends = 0;
    const service = createNotificationService({ store: fake.store, config: CONFIG, sender: async () => {
      sends += 1;
      throw Object.assign(new Error("fake rejection"), { statusCode });
    } });
    assert.equal((await service.notifyAnnouncement(ANNOUNCEMENT)).failed, 1);
    assert.equal(sends, 1);
    assert.equal(fake.calls.some(([method]) => method === "remove"), statusCode === 404 || statusCode === 410);
    assert.equal(fake.calls.some(([method]) => method === "release"), statusCode !== 404 && statusCode !== 410);
    await service.close();
  }
});

test("persisted endpoints are revalidated immediately before sending", async () => {
  const invalid = { ...row("one"), endpoint: "https://127.0.0.1/internal" };
  const mismatch = { ...row("two"), id: "a".repeat(64) };
  const fake = fakeStore([invalid, mismatch]);
  let sends = 0;
  const service = createNotificationService({ store: fake.store, config: CONFIG, sender: async () => { sends += 1; } });
  assert.equal((await service.notifyAnnouncement(ANNOUNCEMENT)).failed, 2);
  assert.equal(sends, 0);
  assert.equal(fake.calls.some(([method]) => method === "claim"), false);
  await service.close();
});

test("close cancels a pending database read without launching the old push", async () => {
  const wait = deferred();
  const fake = fakeStore();
  fake.store.list = () => wait.promise;
  let sends = 0;
  const service = createNotificationService({ store: fake.store, config: CONFIG, sender: async () => { sends += 1; } });
  const notification = service.notifyAnnouncement(ANNOUNCEMENT);
  await tick();
  const closed = service.close();
  assert.equal(service.close(), closed);
  wait.resolve([row("one")]);
  await closed;
  assert.equal((await notification).reason, "closed");
  assert.equal(sends, 0);
  assert.equal((await service.notifyAnnouncement(ANNOUNCEMENT)).reason, "closed");
});

test("close cancels queued sends and handles a late sender rejection", async () => {
  const wait = deferred();
  const fake = fakeStore([row("one"), row("two")]);
  let sends = 0;
  const service = createNotificationService({ store: fake.store, config: CONFIG, sender: () => { sends += 1; return wait.promise; } });
  const first = service.notifyAnnouncement(ANNOUNCEMENT);
  const second = service.notifyAnnouncement({ ...ANNOUNCEMENT, summary: "later" });
  await tick();
  assert.equal(sends, 1);
  await service.close();
  assert.equal((await first).reason, "closed");
  assert.equal((await second).reason, "closed");
  wait.reject(new Error("late fake failure"));
  await tick();
  assert.equal(sends, 1);
});

test("unsubscribe cancels an old snapshot before a delayed database claim", async () => {
  const claim = deferred();
  const fake = fakeStore();
  fake.store.claimAnnouncement = () => claim.promise;
  let sends = 0;
  const service = createNotificationService({ store: fake.store, config: CONFIG, sender: async () => { sends += 1; } });
  const pending = service.notifyAnnouncement(ANNOUNCEMENT);
  await tick();
  await service.unsubscribe({ endpoint: row("one").endpoint });
  claim.resolve(true);
  await pending;
  assert.equal(sends, 0);
  await service.close();
});

test("unsubscribe is ordered after an already-started subscription save", async () => {
  const wait = deferred();
  const fake = fakeStore([]);
  const original = fake.store.upsert;
  fake.store.upsert = async (subscription) => { await wait.promise; return original(subscription); };
  const service = createNotificationService({ store: fake.store, config: CONFIG, sender: async () => {} });
  const saving = service.subscribe(row("one"));
  await tick();
  const removing = service.unsubscribe({ endpoint: row("one").endpoint });
  assert.equal(fake.calls.some(([method]) => method === "remove"), false);
  wait.resolve();
  await saving;
  assert.equal((await removing).removed, true);
  assert.equal(fake.rows.size, 0);
  await service.close();
});

test("announcement queue is bounded and store errors degrade without unhandled rejection", async () => {
  const wait = deferred();
  const fake = fakeStore();
  fake.store.list = () => wait.promise;
  const service = createNotificationService({ store: fake.store, config: CONFIG, sender: async () => {} });
  const pending = Array.from({ length: 8 }, () => service.notifyAnnouncement(ANNOUNCEMENT));
  assert.equal((await service.notifyAnnouncement(ANNOUNCEMENT)).reason, "busy");
  wait.reject(new Error("fake database failure"));
  for (const result of await Promise.all(pending)) assert.equal(result.reason, "unavailable");
  await service.close();
});
