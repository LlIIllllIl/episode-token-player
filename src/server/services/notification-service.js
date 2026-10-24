"use strict";

const crypto = require("node:crypto");
const {
  normalizePushSubscription,
  normalizePushEndpoint,
  subscriptionId,
} = require("./notification-store");

const SAFE_NOTIFICATION_PATH = "/";
const MAX_PENDING_ANNOUNCEMENTS = 8;

// Keep the same small, deterministic version function in the browser module.
// This is a deduplication key, not an authentication or cryptographic hash.
function announcementPayload(input) {
  if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(input.id)
    || typeof input.title !== "string" || !input.title.trim()) return null;
  const title = input.title.trim().slice(0, 120);
  const body = typeof input.summary === "string" ? input.summary.trim().slice(0, 500) : "";
  const text = JSON.stringify([title, body, input.publishedAt ?? null, input.items ?? []]);
  if (text.length > 4096 || Buffer.byteLength(JSON.stringify([title, body]), "utf8") > 2400) return null;
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619) >>> 0;
  }
  return {
    type: "announcement", title, body,
    tag: `episode-player:announcement:${input.id}:${hash.toString(16).padStart(8, "0")}`,
    url: SAFE_NOTIFICATION_PATH,
  };
}

function readVapid(config) {
  if (!config.vapidSubject || !config.vapidPublicKey || !config.vapidPrivateKey) return null;
  const { vapidSubject: subject, vapidPublicKey: publicKey, vapidPrivateKey: privateKey } = config;
  try {
    const url = new URL(subject);
    if (!((url.protocol === "mailto:" && /^[^\s@]+@[^\s@]+$/.test(url.pathname))
      || (url.protocol === "https:" && url.hostname && !url.username && !url.password))
      || url.hash || url.search) return null;
    if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(privateKey)) return null;
    const publicBytes = Buffer.from(publicKey, "base64url");
    const privateBytes = Buffer.from(privateKey, "base64url");
    if (publicBytes.length !== 65 || publicBytes[0] !== 4 || privateBytes.length !== 32
      || publicBytes.toString("base64url") !== publicKey
      || privateBytes.toString("base64url") !== privateKey) return null;
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.setPrivateKey(privateBytes);
    if (!ecdh.getPublicKey().equals(publicBytes)) return null;
    return { subject, publicKey, privateKey };
  } catch {
    return null;
  }
}

function abortError() {
  return Object.assign(new Error("Notification task cancelled"), { name: "AbortError" });
}

function waitForSend(promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(abortError());
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", abort);
    });
    if (signal.aborted) abort();
  });
}

/**
 * Optional Web Push only. Inject web-push's sendNotification; do not hand-roll encryption.
 * Construction starts no timers, network requests or database initialization.
 * Routes must be authenticated, use an 8 KiB JSON body limit and Cache-Control: no-store.
 * GET config -> getPublicConfig(); PUT subscription -> subscribe(body);
 * DELETE subscription -> unsubscribe(body). Never expose store.list() over HTTP.
 * No automatic polling: call notifyAnnouncement(current) explicitly after a trusted update.
 * Await close() before ending the shared MySQL pool. Already accepted pushes cannot be recalled.
 */
function createNotificationService({ store, config = {}, sender } = {}) {
  const vapidDetails = config.enabled === true ? readVapid(config) : null;
  const configured = Boolean(store && vapidDetails && typeof sender === "function");
  const lifetime = new AbortController();
  const revoked = new Set();
  const operations = new Set();
  const mutationQueues = new Map();
  let closed = false;
  let announcementQueue = Promise.resolve();
  let pendingAnnouncements = 0;
  let closePromise = null;

  function getPublicConfig() {
    return { enabled: configured && !closed, publicKey: configured && !closed ? vapidDetails.publicKey : "" };
  }

  function track(promise) {
    operations.add(promise);
    promise.then(() => operations.delete(promise), () => operations.delete(promise));
    return promise;
  }

  function mutate(id, operation) {
    if (operations.size >= 128) {
      return Promise.reject(Object.assign(new Error("通知订阅请求过多"), { statusCode: 429 }));
    }
    const previous = mutationQueues.get(id) || Promise.resolve();
    const task = previous.catch(() => {}).then(() => {
      if (closed) throw Object.assign(new Error("通知服务已关闭"), { statusCode: 503 });
      return operation();
    });
    mutationQueues.set(id, task);
    const done = () => { if (mutationQueues.get(id) === task) mutationQueues.delete(id); };
    task.then(done, done);
    return track(task);
  }

  function subscribe(input) {
    if (!configured || closed) {
      return Promise.reject(Object.assign(new Error("Web Push 未配置或已关闭"), { statusCode: 503 }));
    }
    let subscription;
    try { subscription = normalizePushSubscription(input); } catch (error) { return Promise.reject(error); }
    const id = subscriptionId(subscription.endpoint);
    // Update intent immediately: a subsequent unsubscribe wins over this in-flight PUT.
    revoked.delete(id);
    return mutate(id, () => store.upsert(subscription));
  }

  function unsubscribe(input) {
    if (closed) return Promise.resolve({ removed: false });
    let endpoint;
    try { endpoint = normalizePushEndpoint(input?.endpoint); } catch (error) { return Promise.reject(error); }
    const id = subscriptionId(endpoint);
    revoked.add(id); // Invalidate a pending snapshot before waiting for MySQL.
    while (revoked.size > 256) revoked.delete(revoked.values().next().value);
    return mutate(id, async () => ({ removed: store ? await store.remove(endpoint) : false }));
  }

  async function deliver(payload) {
    const result = { sent: 0, failed: 0, skipped: 0, reason: "" };
    if (closed) return { ...result, reason: "closed" };
    const subscriptions = (await store.list()).slice(0, 100);
    for (const candidate of subscriptions) {
      if (closed) break;
      let subscription;
      let id;
      try {
        // Validate again immediately before the sender, even for persisted rows.
        subscription = normalizePushSubscription(candidate);
        id = subscriptionId(subscription.endpoint);
        if (id !== candidate.id) throw new Error("Subscription identity mismatch");
      } catch {
        result.failed += 1;
        continue;
      }
      if (revoked.has(id) || !await store.claimAnnouncement(id, payload.tag)) {
        result.skipped += 1;
        continue;
      }
      if (closed || revoked.has(id)) {
        if (!closed) await store.releaseAnnouncement(id, payload.tag);
        result.skipped += 1;
        continue;
      }
      try {
        const response = await waitForSend(sender(subscription, JSON.stringify(payload), {
          vapidDetails: { ...vapidDetails },
          TTL: 60,
          urgency: "low",
          contentEncoding: "aes128gcm",
          timeout: 10000,
        }), lifetime.signal);
        if (response?.statusCode && (response.statusCode < 200 || response.statusCode >= 300)) {
          throw Object.assign(new Error("Push service rejected notification"), { statusCode: response.statusCode });
        }
        if (!closed) result.sent += 1;
      } catch (error) {
        if (closed) break;
        result.failed += 1;
        if (Number(error?.statusCode) === 404 || Number(error?.statusCode) === 410) {
          await store.remove(subscription.endpoint);
        } else {
          // No retries/redirect following here. A later explicit update may retry.
          await store.releaseAnnouncement(id, payload.tag);
        }
      }
    }
    if (closed) result.reason = "closed";
    return result;
  }

  function notifyAnnouncement(input) {
    if (!configured || closed) {
      return Promise.resolve({ sent: 0, failed: 0, skipped: 0, reason: closed ? "closed" : "unconfigured" });
    }
    let payload;
    try { payload = announcementPayload(input); } catch { payload = null; }
    if (!payload) return Promise.resolve({ sent: 0, failed: 0, skipped: 0, reason: "invalid" });
    if (pendingAnnouncements >= MAX_PENDING_ANNOUNCEMENTS) {
      return Promise.resolve({ sent: 0, failed: 0, skipped: 0, reason: "busy" });
    }
    pendingAnnouncements += 1;
    const task = announcementQueue.then(() => deliver(payload)).catch(() => ({
      sent: 0, failed: 1, skipped: 0, reason: closed ? "closed" : "unavailable",
    })).finally(() => { pendingAnnouncements -= 1; });
    announcementQueue = task;
    return track(task);
  }

  function close() {
    if (!closePromise) {
      closed = true;
      lifetime.abort();
      closePromise = Promise.allSettled([...operations]).then(() => undefined);
    }
    return closePromise;
  }

  return Object.freeze({ getPublicConfig, subscribe, unsubscribe, notifyAnnouncement, close });
}

module.exports = { SAFE_NOTIFICATION_PATH, announcementPayload, createNotificationService };
