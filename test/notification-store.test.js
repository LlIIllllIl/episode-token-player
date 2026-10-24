"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createNotificationStore, normalizePushEndpoint, normalizePushSubscription, subscriptionId,
} = require("../src/server/services/notification-store");

// Public P-256 generator point and fixed fake auth bytes; never generated credentials.
const PUBLIC_KEY = Buffer.from("046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5", "hex").toString("base64url");
const INPUT = {
  endpoint: "https://fcm.googleapis.com/fcm/send/fake-notification-test",
  expirationTime: null,
  keys: { p256dh: PUBLIC_KEY, auth: Buffer.alloc(16, 1).toString("base64url") },
};
const NOW = 1788825600000;
const TAG = "episode-player:announcement:release-1:1234abcd";

function fakePool(options = {}) {
  const calls = [];
  const execute = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/GET_LOCK/.test(sql)) return [[{ acquired: options.busy ? 0 : 1 }]];
    if (/RELEASE_LOCK/.test(sql)) return [[{ released: 1 }]];
    if (/SELECT COUNT/.test(sql)) return [[{ total: options.count || 0 }]];
    if (/SELECT id FROM/.test(sql)) return [options.existing ? [{ id: subscriptionId(INPUT.endpoint) }] : []];
    if (/INSERT INTO/.test(sql) && options.failInsert) throw new Error("insert failed");
    if (/SELECT id, endpoint/.test(sql)) return [options.rows || []];
    return [{ affectedRows: options.affectedRows ?? 1 }];
  };
  const connection = {
    execute,
    async beginTransaction() { calls.push({ type: "begin" }); },
    async commit() { calls.push({ type: "commit" }); },
    async rollback() { calls.push({ type: "rollback" }); },
    release() { calls.push({ type: "release" }); },
  };
  return {
    calls,
    pool: {
      query: execute, execute,
      async getConnection() { calls.push({ type: "connection" }); return connection; },
    },
  };
}

test("notification endpoints accept only known HTTPS push services", () => {
  for (const endpoint of [INPUT.endpoint, "https://updates.push.services.mozilla.com/wpush/v2/test", "https://web.push.apple.com/test", "https://web.12.push.apple.com/test"]) {
    assert.equal(normalizePushEndpoint(endpoint), endpoint);
  }
  assert.equal(normalizePushEndpoint("https://FCM.GOOGLEAPIS.COM:443/fake"), "https://fcm.googleapis.com/fake");
  for (const endpoint of [
    "http://fcm.googleapis.com/send/fake", "https://fcm.googleapis.com:444/fake",
    "https://user:secret@fcm.googleapis.com/fake", "https://@fcm.googleapis.com/fake",
    "https://fcm.googleapis.com.evil.example/fake", "https://evil-fcm.googleapis.com/fake",
    "https://fcm.googleapis.com/fake#fragment", "https://fcm.googleapis.com/fake#",
    "https://fcm.googleapis.com./fake", "https://fcm.googleapis.com/", "https://fcm.googleapis.com",
    "https://%66cm.googleapis.com/fake", "https://fcm.googleapis.com\\@evil.example/fake",
    "https://evilpush.apple.com/fake", "https://push.apple.com.evil.example/fake",
    "https://push.apple.com/fake", "https://fcm.googleapis.com/\nfake",
    "https://127.0.0.1/fake", "https://2130706433/fake", "https://[::1]/fake",
    "https://169.254.169.254/latest/meta-data", "https://localhost/fake",
    "https://fcm.googleapis.com/" + "x".repeat(2048), "ftp://fcm.googleapis.com/fake", null,
  ]) {
    assert.throws(() => normalizePushEndpoint(endpoint), (error) => error.statusCode === 400, String(endpoint));
  }
});

test("notification subscriptions validate canonical keys, points and expiry", () => {
  assert.deepEqual(normalizePushSubscription({ ...INPUT, arbitrary: "ignored" }), INPUT);
  assert.equal(normalizePushSubscription({ ...INPUT, keys: { ...INPUT.keys, auth: `${INPUT.keys.auth}==` } }).keys.auth, INPUT.keys.auth);
  for (const input of [null, [], {},
    { ...INPUT, expirationTime: "123" }, { ...INPUT, expirationTime: Infinity }, { ...INPUT, expirationTime: -1 },
    { ...INPUT, keys: { ...INPUT.keys, auth: "a".repeat(22) } },
    { ...INPUT, keys: { ...INPUT.keys, auth: "a".repeat(300) } },
    { ...INPUT, keys: { ...INPUT.keys, p256dh: Buffer.alloc(65, 4).toString("base64url") } },
    { ...INPUT, keys: { ...INPUT.keys, p256dh: "!".repeat(87) } },
  ]) assert.throws(() => normalizePushSubscription(input), (error) => error.statusCode === 400);
  assert.match(subscriptionId(INPUT.endpoint), /^[a-f0-9]{64}$/);
});

test("notification store initializes explicitly and persists canonical subscriptions", async () => {
  const fake = fakePool({ rows: [{
    id: subscriptionId(INPUT.endpoint), endpoint: INPUT.endpoint, ...INPUT.keys, expirationTime: String(NOW + 1000),
  }] });
  const store = createNotificationStore({ pool: fake.pool, now: () => NOW });
  assert.deepEqual(fake.calls, []);
  await store.initialize();
  const item = await store.upsert({ ...INPUT, expirationTime: NOW + 1000 });
  assert.deepEqual(item, { id: subscriptionId(INPUT.endpoint) });
  assert.deepEqual(await store.list(), [{ ...INPUT, id: item.id, expirationTime: NOW + 1000 }]);
  assert.equal(await store.remove(INPUT.endpoint), true);
  const ddl = fake.calls.find((call) => /CREATE TABLE/.test(call.sql));
  assert.match(ddl.sql, /notification_subscriptions/);
  assert.match(ddl.sql, /PRIMARY KEY \(id\)/);
  const insert = fake.calls.find((call) => /INSERT INTO/.test(call.sql));
  assert.match(insert.sql, /ON DUPLICATE KEY UPDATE/);
  assert.equal(insert.params[1], INPUT.endpoint);
  assert.ok(insert.params.includes(INPUT.keys.p256dh));
  const list = fake.calls.find((call) => /SELECT id, endpoint/.test(call.sql));
  assert.match(list.sql, /LIMIT 50/);
  assert.deepEqual(list.params, [NOW]);
  assert.ok(fake.calls.some((call) => /expiration_time <= \?/.test(call.sql)));
  assert.ok(fake.calls.some((call) => call.type === "commit"));
  assert.equal(fake.calls.filter((call) => /GET_LOCK/.test(call.sql)).length, 2);
  assert.equal(fake.calls.filter((call) => /RELEASE_LOCK/.test(call.sql)).length, 2);
});

test("notification subscription cap rejects new rows but permits idempotent renewal", async () => {
  const full = fakePool({ count: 2 });
  const store = createNotificationStore({ pool: full.pool, maxSubscriptions: 2, now: () => NOW });
  await assert.rejects(store.upsert(INPUT), (error) => error.statusCode === 429);
  assert.equal(full.calls.some((call) => /INSERT INTO/.test(call.sql)), false);
  assert.ok(full.calls.some((call) => call.type === "rollback"));
  const renewal = fakePool({ count: 2, existing: true });
  await createNotificationStore({ pool: renewal.pool, maxSubscriptions: 2, now: () => NOW }).upsert(INPUT);
  assert.equal(renewal.calls.some((call) => /SELECT COUNT/.test(call.sql)), false);
  for (const maxSubscriptions of [0, 101, 1.1, NaN, "50"]) {
    assert.throws(() => createNotificationStore({ pool: full.pool, maxSubscriptions }), /between 1 and 100/);
  }
  assert.throws(() => createNotificationStore(), /requires a MySQL pool/);
});

test("notification store failures roll back and release locks and connections", async () => {
  for (const options of [{ failInsert: true }, { busy: true }]) {
    const fake = fakePool(options);
    await assert.rejects(createNotificationStore({ pool: fake.pool, now: () => NOW }).upsert(INPUT),
      (error) => options.busy ? error.statusCode === 503 : /insert failed/.test(error.message));
    assert.ok(fake.calls.some((call) => call.type === "release"));
    assert.equal(fake.calls.some((call) => call.type === "commit"), false);
    assert.equal(fake.calls.some((call) => call.type === "rollback"), !options.busy);
    assert.equal(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql)), !options.busy);
  }
});

test("invalid endpoints and expired subscriptions never reach MySQL", async () => {
  const fake = fakePool();
  const store = createNotificationStore({ pool: fake.pool, now: () => NOW });
  await assert.rejects(store.upsert({ ...INPUT, expirationTime: NOW }), /过期/);
  await assert.rejects(store.upsert({ ...INPUT, endpoint: "https://127.0.0.1/fake" }));
  await assert.rejects(store.remove("https://evil.example/fake"));
  await assert.rejects(store.claimAnnouncement("not-an-id", TAG));
  assert.deepEqual(fake.calls, []);
});

test("announcement deduplication uses an atomic persistent conditional claim", async () => {
  const fake = fakePool();
  const store = createNotificationStore({ pool: fake.pool, now: () => NOW });
  const id = subscriptionId(INPUT.endpoint);
  assert.equal(await store.claimAnnouncement(id, TAG), true);
  await store.releaseAnnouncement(id, TAG);
  const claim = fake.calls[0];
  assert.match(claim.sql, /announcement_tag <> \?/);
  assert.match(claim.sql, /expiration_time IS NULL OR expiration_time > \?/);
  assert.deepEqual(claim.params, [TAG, id, TAG, NOW]);
  assert.match(fake.calls[1].sql, /WHERE id = \? AND announcement_tag = \?/);
  assert.equal(await createNotificationStore({ pool: fakePool({ affectedRows: 0 }).pool }).claimAnnouncement(id, TAG), false);
});
