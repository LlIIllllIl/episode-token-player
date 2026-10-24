"use strict";

// No fetch handler, remote scripts, bearer tokens, polling or arbitrary click targets.
const NOTIFICATION_CACHE = "episode-player-notifications-v1";
const NOTIFICATION_STATE_URL = new URL("/__episode-player-notification-state__", self.location.origin).href;
const NOTIFICATION_HOME = new URL("/", self.location.origin).href;
const NOTIFICATION_PREFIX = "episode-player:";
const ANNOUNCEMENT_TAG = /^episode-player:announcement:[a-z0-9][a-z0-9._-]{0,63}:[a-f0-9]{8}$/i;
let notificationQueue = Promise.resolve();
let notificationEpoch = 0;
let pushDisabled = false;

function enqueueNotification(task) {
  const result = notificationQueue.then(task);
  notificationQueue = result.catch(() => {});
  return notificationQueue;
}

async function readNotificationState() {
  const cache = await caches.open(NOTIFICATION_CACHE);
  const response = await cache.match(NOTIFICATION_STATE_URL);
  const data = response ? await response.json() : {};
  return {
    enabled: data.enabled === true,
    seen: Array.isArray(data.seen) ? data.seen.filter((tag) => typeof tag === "string" && ANNOUNCEMENT_TAG.test(tag)).slice(-64) : [],
  };
}

async function saveNotificationState(state) {
  const cache = await caches.open(NOTIFICATION_CACHE);
  await cache.put(NOTIFICATION_STATE_URL, new Response(JSON.stringify(state), {
    headers: { "content-type": "application/json" },
  }));
}

async function closePlayerNotifications(tag) {
  try {
    const notifications = await self.registration.getNotifications(tag ? { tag } : {});
    notifications.filter((item) => String(item.tag || "").startsWith(NOTIFICATION_PREFIX)).forEach((item) => item.close());
  } catch { /* Permission can change while an operation is pending. */ }
}

self.addEventListener("install", (event) => {
  event.waitUntil(Promise.resolve().then(() => self.skipWaiting()).catch(() => {}));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.resolve().then(() => self.clients.claim()).catch(() => {}));
});

self.addEventListener("message", (event) => {
  let sameOrigin = false;
  try { sameOrigin = new URL(event.source?.url).origin === self.location.origin; } catch { /* Not a WindowClient. */ }
  if (!sameOrigin) return;
  if (["episode-player:notification-seen", "episode-player:notification-remember"].includes(event.data?.type)) {
    const { type, tag } = event.data;
    if (typeof tag !== "string" || !ANNOUNCEMENT_TAG.test(tag)) return;
    event.waitUntil(enqueueNotification(async () => {
      try {
        const state = await readNotificationState();
        const seen = state.seen.includes(tag);
        if (type === "episode-player:notification-remember" && !seen) {
          state.seen = [...state.seen, tag].slice(-64);
          await saveNotificationState(state);
        }
        event.ports?.[0]?.postMessage({ ok: true, seen });
      } catch { event.ports?.[0]?.postMessage({ ok: false }); }
    }));
    return;
  }
  if (event.data?.type !== "episode-player:notification-preference" || typeof event.data.enabled !== "boolean") return;
  const enabled = event.data.enabled;
  if (!enabled) {
    pushDisabled = true;
    notificationEpoch += 1; // Invalidate an already-started push before awaiting any storage.
  }
  event.waitUntil(enqueueNotification(async () => {
    try {
      const state = await readNotificationState();
      state.enabled = enabled;
      await saveNotificationState(state);
      pushDisabled = !enabled;
      if (!enabled) await closePlayerNotifications();
      event.ports?.[0]?.postMessage({ ok: true });
    } catch {
      pushDisabled = true; // Storage failure must fail closed.
      event.ports?.[0]?.postMessage({ ok: false });
    }
  }));
});

self.addEventListener("push", (event) => {
  const token = notificationEpoch;
  event.waitUntil(enqueueNotification(async () => {
    let data;
    try { data = event.data?.json(); } catch { return; }
    if (!data || data.type !== "announcement" || typeof data.title !== "string" || !data.title.trim()
      || typeof data.tag !== "string" || !ANNOUNCEMENT_TAG.test(data.tag) || data.title.length > 120
      || typeof data.body !== "string" || data.body.length > 500) return;
    const state = await readNotificationState();
    if (pushDisabled || !state.enabled || token !== notificationEpoch || state.seen.includes(data.tag)) return;
    const shown = await self.registration.getNotifications({ tag: data.tag });
    if (pushDisabled || token !== notificationEpoch) return;
    if (!shown.length) {
      await self.registration.showNotification(data.title, {
        body: data.body,
        tag: data.tag,
        renotify: false,
        data: { url: "/" },
      });
    }
    if (pushDisabled || token !== notificationEpoch) {
      await closePlayerNotifications(data.tag);
      return;
    }
    state.seen = [...state.seen.filter((tag) => tag !== data.tag), data.tag].slice(-64);
    await saveNotificationState(state);
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(Promise.resolve().then(async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // Never navigate to event.notification.data.url, query strings, or third-party URLs.
    const home = windows.find((client) => client.url === NOTIFICATION_HOME);
    if (home) {
      try { await home.focus(); return; } catch { /* Try opening a safe window instead. */ }
    }
    await self.clients.openWindow(NOTIFICATION_HOME);
  }).catch(() => {}));
});
