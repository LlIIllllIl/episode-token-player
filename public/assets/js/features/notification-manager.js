export const NOTIFICATION_SW_URL = "/notification-sw.js";
export const NOTIFICATION_PREFERENCE_KEY = "episode-player-notifications-enabled";
export const NOTIFICATION_HISTORY_KEY = "episode-player-notification-history";
const MAX_HISTORY = 64;
const PREFIX = "episode-player:";

function fingerprint(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

// Keep this version format aligned with notification-service.js and notification-sw.js.
export function announcementNotification(input) {
  if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(input.id)
    || typeof input.title !== "string" || !input.title.trim()) return null;
  const title = input.title.trim().slice(0, 120);
  const body = typeof input.summary === "string" ? input.summary.trim().slice(0, 500) : "";
  const text = JSON.stringify([title, body, input.publishedAt ?? null, input.items ?? []]);
  if (text.length > 4096 || new TextEncoder().encode(JSON.stringify([title, body])).length > 2400) return null;
  return { title, body, tag: `${PREFIX}announcement:${input.id}:${fingerprint(text)}` };
}

/**
 * No permission prompts, requests or timers on construction. Call enable() directly
 * from a user click. Pass the authenticated createApiClient request function for Web Push.
 * Local notifications work only while the document is running; Web Push is separate.
 * Await logout()/disable() BEFORE clearing the bearer token. destroy()/pagehide cancel
 * page work only, leaving an explicitly enabled Web Push subscription alive.
 */
export function createNotificationManager({
  apiRequest,
  onStatus = () => {},
  windowRef = globalThis,
  documentRef = windowRef.document,
  operationTimeoutMs = 8000,
} = {}) {
  const win = windowRef;
  const NotificationApi = win.Notification;
  const navigatorRef = win.navigator;
  const setTimer = win.setTimeout?.bind(win) || globalThis.setTimeout;
  const clearTimer = win.clearTimeout?.bind(win) || globalThis.clearTimeout;
  const timeoutMs = Number.isFinite(operationTimeoutMs)
    ? Math.max(1, Math.min(operationTimeoutMs, 30000)) : 8000;
  let storage;
  try { storage = win.localStorage; } catch { /* Storage can be disabled independently. */ }
  const read = (key) => { try { return storage?.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { storage?.setItem(key, value); } catch { /* Memory-only fallback. */ } };
  const history = new Set();
  try {
    const saved = JSON.parse(read(NOTIFICATION_HISTORY_KEY) || "[]");
    if (Array.isArray(saved)) {
      saved.slice(-MAX_HISTORY).filter((tag) => typeof tag === "string" && tag.startsWith(`${PREFIX}announcement:`)
        && tag.length <= 128).forEach((tag) => history.add(tag));
    }
  } catch { /* Ignore corrupt history. */ }
  const pendingTags = new Map();
  const desktopNotifications = new Set();
  let enabled = false;
  let webPushEnabled = false;
  let destroyed = false;
  let reason = "disabled";
  let epoch = 0;
  let controller = new AbortController();
  let registration = null;
  let subscription = null;
  let enablePromise = null;
  let cleanupPromise = null;

  function permission() {
    try { return NotificationApi?.permission || "default"; } catch { return "default"; }
  }
  function getState() {
    return {
      enabled, webPushEnabled, reason, permission: permission(),
      supported: Boolean(NotificationApi && typeof NotificationApi.requestPermission === "function"),
      secureContext: win.isSecureContext === true,
    };
  }
  function status(nextReason) {
    reason = nextReason;
    const state = getState();
    try { Promise.resolve(onStatus(state)).catch(() => {}); } catch { /* UI callbacks are not trusted. */ }
    return state;
  }
  function current(token) { return !destroyed && token === epoch && !controller.signal.aborted; }
  function invalidate() {
    epoch += 1;
    controller.abort();
    controller = new AbortController();
    enablePromise = null;
    pendingTags.clear();
  }
  function bounded(promise, signal = controller.signal) {
    return new Promise((resolve, reject) => {
      let timer;
      const cleanup = () => { clearTimer(timer); signal?.removeEventListener("abort", abort); };
      const finish = (fn, value) => { cleanup(); fn(value); };
      const abort = () => finish(reject, Object.assign(new Error("Cancelled"), { name: "AbortError" }));
      timer = setTimer(() => finish(reject, Object.assign(new Error("Notification operation timed out"), { name: "TimeoutError" })), timeoutMs);
      signal?.addEventListener("abort", abort, { once: true });
      Promise.resolve(promise).then((value) => finish(resolve, value), (error) => finish(reject, error));
      if (signal?.aborted) abort();
    });
  }

  async function getRegistration(token) {
    if (!current(token)) throw new Error("Cancelled");
    if (registration?.active?.state === "activated") return registration;
    const serviceWorker = navigatorRef?.serviceWorker;
    if (!serviceWorker?.register) return null;
    const candidate = await bounded(serviceWorker.register(NOTIFICATION_SW_URL, { scope: "/" }));
    if (!current(token)) return null;
    registration = candidate;
    if (candidate.active?.state !== "activated") {
      const worker = candidate.installing || candidate.waiting || candidate.active;
      if (!worker) throw new Error("No notification service worker");
      let change;
      try {
        await bounded(new Promise((resolve, reject) => {
          change = () => {
            if (worker.state === "activated") resolve();
            if (worker.state === "redundant") reject(new Error("Notification worker is redundant"));
          };
          worker.addEventListener("statechange", change);
          change();
        }));
      } finally {
        worker.removeEventListener("statechange", change);
      }
    }
    return candidate;
  }

  async function workerRequest(target, message, signal = controller.signal) {
    if (!target?.active?.postMessage) return null;
    const Channel = win.MessageChannel;
    if (!Channel) {
      target.active.postMessage(message);
      return null; // Without acknowledgement, never claim Web Push is enabled.
    }
    const channel = new Channel();
    try {
      return await bounded(new Promise((resolve, reject) => {
        channel.port1.onmessage = (event) => event.data?.ok === true ? resolve(event.data) : reject(new Error("Worker request failed"));
        target.active.postMessage(message, [channel.port2]);
      }), signal);
    } finally {
      channel.port1.close();
      channel.port2.close();
    }
  }
  async function workerPreference(target, pushEnabled, signal = controller.signal) {
    return Boolean(await workerRequest(target, { type: "episode-player:notification-preference", enabled: pushEnabled }, signal));
  }

  async function closeShown(target = registration, tag) {
    if (target?.getNotifications) {
      try {
        const notifications = await bounded(target.getNotifications(tag ? { tag } : {}), null);
        notifications.filter((item) => String(item.tag || "").startsWith(PREFIX)).forEach((item) => item.close());
      } catch { /* A revoked permission or stopped worker must not break logout. */ }
    }
    for (const item of desktopNotifications) {
      if (!tag || item.tag === tag) {
        try { item.close(); } catch { /* Already closed. */ }
        desktopNotifications.delete(item);
      }
    }
  }

  async function removeSubscription(value) {
    let cleaned = true;
    if (value?.endpoint && apiRequest) {
      try {
        await bounded(apiRequest("/api/notifications/subscription", {
          method: "DELETE", body: { endpoint: value.endpoint }, keepalive: true,
        }), null);
      } catch { cleaned = false; }
    }
    if (value?.unsubscribe) {
      try { cleaned = await bounded(value.unsubscribe(), null) !== false && cleaned; } catch { cleaned = false; }
    }
    return cleaned;
  }

  async function enablePush(target, token) {
    if (!apiRequest || !target?.pushManager || !win.PushManager) return "push-unsupported";
    const config = await bounded(apiRequest("/api/notifications/config", { signal: controller.signal }));
    if (!current(token)) return "cancelled";
    if (config?.enabled !== true || !/^[A-Za-z0-9_-]{87}$/.test(config.publicKey || "")) return "push-unconfigured";
    const bytes = Uint8Array.from(win.atob(config.publicKey.replace(/-/g, "+").replace(/_/g, "/") + "="), (char) => char.charCodeAt(0));
    if (bytes.length !== 65 || bytes[0] !== 4) return "push-unconfigured";
    let value = await bounded(target.pushManager.getSubscription());
    if (!current(token)) return "cancelled";
    if (!value) {
      const nativeTask = target.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      let abandoned = false;
      // subscribe() is not abortable. Clean up a late subscription after logout/timeout.
      Promise.resolve(nativeTask).then((late) => {
        if (abandoned || !current(token)) void removeSubscription(late);
      }, () => {});
      try { value = await bounded(nativeTask); } catch (error) { abandoned = true; throw error; }
    }
    if (!current(token)) return "cancelled";
    subscription = value;
    let abandonedSave = false;
    const save = apiRequest("/api/notifications/subscription", {
      method: "PUT", body: value.toJSON(), signal: controller.signal,
    });
    Promise.resolve(save).then(() => {
      if (abandonedSave || !current(token)) void removeSubscription(value);
    }, () => {});
    try { await bounded(save); } catch (error) { abandonedSave = true; throw error; }
    if (!current(token)) return "cancelled";
    if (!await workerPreference(target, true)) throw new Error("Worker preference not acknowledged");
    if (!current(token)) return "cancelled";
    webPushEnabled = true;
    return "enabled";
  }

  // Do not insert an await before requestPermission: iOS requires direct user activation.
  function enable({ userGesture = false, webPush = false } = {}) {
    if (destroyed) return Promise.resolve(status("destroyed"));
    if (userGesture !== true || navigatorRef?.userActivation?.isActive === false) {
      return Promise.resolve(status("user-gesture-required"));
    }
    if (cleanupPromise) return Promise.resolve(status("closing"));
    if (enablePromise) return enablePromise;
    if (win.isSecureContext !== true) return Promise.resolve(status("insecure-context"));
    if (!getState().supported) return Promise.resolve(status("unsupported"));
    if (permission() === "denied") {
      enabled = false;
      webPushEnabled = false;
      return Promise.resolve(status("denied"));
    }
    const token = epoch;
    let requested;
    try {
      requested = permission() === "granted" ? Promise.resolve("granted") : NotificationApi.requestPermission();
    } catch {
      return Promise.resolve(status("permission-failed"));
    }
    const task = (async () => {
      try {
        const granted = await bounded(requested);
        if (!current(token)) return getState();
        if (granted !== "granted") return status(granted === "denied" ? "denied" : "permission-dismissed");
        enabled = true;
        write(NOTIFICATION_PREFERENCE_KEY, "true");
        let target = null;
        try { target = await getRegistration(token); } catch { /* Desktop constructor fallback. */ }
        if (!current(token)) return getState();
        if (webPush) {
          webPushEnabled = false;
          try {
            const pushReason = await enablePush(target, token);
            return current(token) ? status(pushReason) : getState();
          } catch {
            if (!current(token)) return getState();
            await workerPreference(target, false).catch(() => {});
            await removeSubscription(subscription);
            subscription = null;
            if (!current(token)) return getState();
            return status("push-failed");
          }
        }
        return status("enabled");
      } catch {
        return current(token) ? status("permission-failed") : getState();
      } finally {
        if (current(token)) enablePromise = null;
      }
    })();
    enablePromise = task;
    return task;
  }

  function remember(tag) {
    history.add(tag);
    while (history.size > MAX_HISTORY) history.delete(history.values().next().value);
    write(NOTIFICATION_HISTORY_KEY, JSON.stringify([...history].filter((key) => key.startsWith(`${PREFIX}announcement:`))));
  }

  function show(payload, backgroundOnly = false) {
    const hidden = () => documentRef?.hidden === true || documentRef?.visibilityState === "hidden";
    if (!enabled || destroyed || permission() !== "granted") return Promise.resolve({ shown: false, reason: "disabled" });
    if (!payload) return Promise.resolve({ shown: false, reason: "invalid" });
    if (backgroundOnly && !hidden()) return Promise.resolve({ shown: false, reason: "foreground" });
    if (history.has(payload.tag)) return Promise.resolve({ shown: false, reason: "duplicate" });
    if (pendingTags.has(payload.tag)) return pendingTags.get(payload.tag);
    const token = epoch;
    const valid = () => current(token) && enabled && permission() === "granted" && (!backgroundOnly || hidden());
    const task = (async () => {
      const options = { body: payload.body, tag: payload.tag, renotify: false, data: { url: "/" } };
      let target = null;
      try { target = await getRegistration(token); } catch { /* Graceful desktop fallback. */ }
      if (!valid()) return { shown: false, reason: "cancelled" };
      const isAnnouncement = payload.tag.startsWith(`${PREFIX}announcement:`);
      if (isAnnouncement && target?.active?.postMessage && win.MessageChannel) {
        try {
          const response = await workerRequest(target, { type: "episode-player:notification-seen", tag: payload.tag });
          if (!valid()) return { shown: false, reason: "cancelled" };
          if (response?.seen === true) {
            remember(payload.tag);
            return { shown: false, reason: "duplicate" };
          }
        } catch { /* A page-only notification can still work without Cache Storage. */ }
        if (!valid()) return { shown: false, reason: "cancelled" };
      }
      if (target?.showNotification) {
        let abandoned = false;
        try {
          const nativeTask = target.showNotification(payload.title, options);
          Promise.resolve(nativeTask).then(() => {
            if (abandoned || !valid()) void closeShown(target, payload.tag);
          }, () => {});
          await bounded(nativeTask);
          if (!valid()) return { shown: false, reason: "cancelled" };
          remember(payload.tag);
          if (isAnnouncement) {
            await workerRequest(target, { type: "episode-player:notification-remember", tag: payload.tag }).catch(() => {});
          }
          return valid() ? { shown: true, channel: "service-worker" } : { shown: false, reason: "cancelled" };
        } catch (error) {
          abandoned = true;
          if (!valid()) return { shown: false, reason: "cancelled" };
          if (error?.name === "TimeoutError") {
            return { shown: false, reason: "notification-failed" }; // Avoid a second notification while SW is pending.
          }
        }
      }
      try {
        // Most mobile browsers throw here; that failure is intentionally handled.
        const notification = new NotificationApi(payload.title, options);
        desktopNotifications.add(notification);
        notification.onclose = () => desktopNotifications.delete(notification);
        notification.onclick = () => {
          try {
            notification.close();
            if (win.location?.pathname !== "/") win.location?.assign?.("/");
            win.focus?.();
          } catch { /* Browser may refuse focus/navigation. */ }
        };
        if (desktopNotifications.size > MAX_HISTORY) {
          const oldest = desktopNotifications.values().next().value;
          oldest.close();
          desktopNotifications.delete(oldest);
        }
        remember(payload.tag);
        if (isAnnouncement) {
          await workerRequest(target, { type: "episode-player:notification-remember", tag: payload.tag }).catch(() => {});
        }
        return valid() ? { shown: true, channel: "page" } : { shown: false, reason: "cancelled" };
      } catch {
        status("notification-failed");
        return { shown: false, reason: "notification-failed" };
      }
    })().catch(() => ({ shown: false, reason: "notification-failed" })).finally(() => {
      if (pendingTags.get(payload.tag) === task) pendingTags.delete(payload.tag);
    });
    pendingTags.set(payload.tag, task);
    return task;
  }

  function notifyAnnouncement(input) {
    try { return show(announcementNotification(input)); } catch { return Promise.resolve({ shown: false, reason: "invalid" }); }
  }
  function notifyPlaybackComplete(input = {}) {
    if (typeof input.id !== "string" || !input.id || input.id.length > 4096) {
      return Promise.resolve({ shown: false, reason: "invalid" });
    }
    return show({
      title: "本集播放完成",
      body: [input.dramaName, input.episodeTitle].filter((text) => typeof text === "string").join(" · ").slice(0, 300),
      tag: `${PREFIX}playback:${fingerprint(input.id)}`,
    }, true);
  }

  function disable() {
    if (cleanupPromise) return cleanupPromise;
    enabled = false;
    webPushEnabled = false;
    invalidate();
    write(NOTIFICATION_PREFERENCE_KEY, "false");
    status("disabled");
    const task = (async () => {
      let target = registration;
      let cleaned = true;
      if (!target && navigatorRef?.serviceWorker?.getRegistration) {
        try { target = await bounded(navigatorRef.serviceWorker.getRegistration("/"), null); } catch { cleaned = false; }
      }
      // Start deletion while the caller's bearer token is still present; do not wait
      // for a worker acknowledgement or OS notification enumeration first.
      const cleanupSubscription = async () => {
        let value = subscription;
        if (!value && target?.pushManager?.getSubscription) {
          try { value = await bounded(target.pushManager.getSubscription(), null); } catch { return false; }
        }
        const removed = await removeSubscription(value);
        subscription = null;
        return removed;
      };
      const results = await Promise.all([
        cleanupSubscription(),
        target ? workerPreference(target, false, null).catch(() => false) : Promise.resolve(true),
        closeShown(target),
      ]);
      cleaned = results[0] && results[1] && cleaned;
      return status(cleaned ? "disabled" : "cleanup-failed");
    })().catch(() => status("cleanup-failed")).finally(() => { cleanupPromise = null; });
    cleanupPromise = task;
    return task;
  }

  function destroy() {
    if (destroyed) return Promise.resolve(getState());
    destroyed = true;
    enabled = false;
    invalidate();
    win.removeEventListener?.("pagehide", handlePageHide);
    return closeShown().then(() => status("destroyed"));
  }
  function handlePageHide() {
    // A closed page cannot schedule playback-completion notifications. Web Push opt-in survives.
    enabled = false;
    invalidate();
    void closeShown();
  }
  win.addEventListener?.("pagehide", handlePageHide);

  return Object.freeze({ enable, getState, notifyAnnouncement, notifyPlaybackComplete, disable, logout: disable, destroy });
}
