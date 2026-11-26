import { mountLongPress } from "./touch-gestures.js?v=mobile-p0-20261120";

const activeMenus = new WeakMap();

export function safeActionUrl(value, base) {
  try {
    const url = new URL(String(value || ""), base);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

export async function copyAddress(value, doc = document) {
  if (!value) throw new Error("暂无可复制的地址");
  try {
    if (doc.defaultView.navigator.clipboard?.writeText) {
      await doc.defaultView.navigator.clipboard.writeText(value);
      return;
    }
  } catch { /* Fall back for non-secure origins and denied clipboard access. */ }
  const input = doc.createElement("textarea");
  input.value = value;
  input.setAttribute("readonly", "");
  input.className = "context-copy-input";
  const previous = doc.activeElement;
  (doc.querySelector("dialog[open]") || doc.body).appendChild(input);
  try {
    input.select();
    if (!doc.execCommand?.("copy")) throw new Error("无法复制，请检查浏览器剪贴板权限");
  } finally {
    input.remove();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }
}

export async function shareEpisodeAddress({ url, title }, doc = document) {
  if (!url) throw new Error("本集暂无可分享地址");
  const navigator = doc.defaultView.navigator;
  if (navigator.share) {
    try { await navigator.share({ title, url }); return "shared"; }
    catch (error) { if (error.name === "AbortError") return "cancelled"; }
  }
  await copyAddress(url, doc);
  return "copied";
}

// getItems is evaluated at opening time: busy/watchlisted/watched state must
// never be a snapshot taken when a search card or virtual row was first built.
export function mountContextMenu(root, { selector, getItems, isEnabled = () => true, onError, onMessage, longPressDelay } = {}) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  let menu = null;
  let anchor = null;
  // 打开瞬间的锚点位置。滚动监听据此区分「锚点真的移动了」和
  // 「聚焦遗留的排队 scroll 事件」，后者不能关闭菜单。
  let anchorRect = null;
  let destroyed = false;

  function findTarget(event) {
    const target = event.target?.closest?.(selector);
    return target && root.contains(target) && isEnabled(target, event) ? target : null;
  }
  function close({ restoreFocus = true } = {}) {
    if (!menu) return;
    menu.remove();
    menu = null;
    if (activeMenus.get(doc) === controller) activeMenus.delete(doc);
    if (restoreFocus) {
      const target = anchor?.isConnected ? anchor : root.querySelector('[tabindex="0"]');
      target?.focus({ preventScroll: true });
    }
    anchor = null;
    anchorRect = null;
  }
  function open(target, { clientX, clientY } = {}) {
    if (destroyed || !isEnabled(target)) return;
    const actions = (getItems(target) || []).filter(Boolean);
    if (!actions.length) return;
    activeMenus.get(doc)?.close({ restoreFocus: false });
    close({ restoreFocus: false });
    anchor = target;
    menu = doc.createElement("div");
    menu.className = "enhancement-context-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "更多操作");
    actions.forEach(action => {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "enhancement-menu-action";
      button.textContent = action.label;
      button.setAttribute("role", "menuitem");
      button.disabled = Boolean(action.disabled);
      button.tabIndex = -1;
      button.addEventListener("click", () => {
        // Close before invoking to retain the click's user activation for share.
        close();
        try {
          Promise.resolve(action.run?.()).then(message => {
            if (!destroyed && typeof message === "string") onMessage?.(message);
          }).catch(error => { if (!destroyed) onError?.(error); });
        } catch (error) { onError?.(error); }
      });
      menu.appendChild(button);
    });
    (root.closest("dialog[open]") || doc.body).appendChild(menu);
    const rect = target.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(clientX ?? rect.left, win.innerWidth - menuRect.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(clientY ?? rect.bottom, win.innerHeight - menuRect.height - 8))}px`;
    activeMenus.set(doc, controller);
    menu.querySelector("button:not([disabled])")?.focus({ preventScroll: true });
    // 记录打开瞬间的锚点位置，供 handleScroll 判定后续滚动是否真的移动了目标。
    anchorRect = rect;
  }
  function handleContext(event) {
    const target = findTarget(event);
    if (!target) return;
    event.preventDefault();
    longPress.consume(target);
    // The OS contextmenu event can arrive after our long-press timer. Do not
    // remove the newly-focused menu and re-open it under the still-held finger.
    if (menu && anchor === target) return;
    open(target, event);
  }
  function handleKeydown(event) {
    if (event.defaultPrevented) return;
    if (!menu) {
      if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
      const target = findTarget(event);
      if (target) { event.preventDefault(); event.stopPropagation(); open(target); }
      return;
    }
    if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(); return; }
    if (event.key === "Tab") { close(); return; }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const buttons = [...menu.querySelectorAll("button:not([disabled])")];
    if (!buttons.length) return;
    const current = buttons.indexOf(doc.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (current + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
    event.preventDefault();
    event.stopPropagation();
    buttons[next].focus();
  }
  function handleOutside(event) { if (menu && !menu.contains(event.target)) close({ restoreFocus: false }); }
  // 窗口尺寸变化会让已定位的菜单失效，无论锚点是否移动都要关闭。
  function handleResize() { close(); }
  function handleScroll(event) {
    if (!menu || menu.contains(event.target)) return;
    // 浏览器会把聚焦引起的滚动异步派发到下一帧。若锚点本身没移动，
    // 这类排队事件只是回放，菜单必须保留，否则键盘用户用 Tab 聚焦后
    // 立刻按 Shift+F10，菜单会一闪而过。
    const rect = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
    if (
      !rect
      || !anchorRect
      || Math.abs(rect.top - anchorRect.top) > 0.5
      || Math.abs(rect.left - anchorRect.left) > 0.5
    ) {
      close();
    }
  }
  const longPress = mountLongPress(root, {
    selector, delay: longPressDelay, isEnabled,
    onLongPress: (target, position) => open(target, position),
  });
  root.addEventListener("contextmenu", handleContext);
  doc.addEventListener("keydown", handleKeydown);
  doc.addEventListener("pointerdown", handleOutside, true);
  win.addEventListener("resize", handleResize);
  win.addEventListener("scroll", handleScroll, true);
  const controller = {
    open,
    close,
    destroy() {
      destroyed = true;
      close({ restoreFocus: false });
      longPress.destroy();
      root.removeEventListener("contextmenu", handleContext);
      doc.removeEventListener("keydown", handleKeydown);
      doc.removeEventListener("pointerdown", handleOutside, true);
      win.removeEventListener("resize", handleResize);
      win.removeEventListener("scroll", handleScroll, true);
    },
  };
  return controller;
}

const WATCHED_STORAGE_KEY = "etp:device-watched:v1";
const MAX_WATCHED_EPISODES = 2000;

// This is an explicit, device-local annotation, not server playback progress.
// Identity includes drama and source, so the same index in another list cannot
// inherit it. Resolved (often expiring) media URLs are deliberately not keys.
export function createDeviceWatchedStore(win = window) {
  let entries = [];
  let storage;
  try {
    storage = win.localStorage;
    const raw = JSON.parse(storage.getItem(WATCHED_STORAGE_KEY) || "[]");
    if (Array.isArray(raw)) entries = raw.filter(value => typeof value === "string").slice(-MAX_WATCHED_EPISODES);
  } catch { /* Corrupt or unavailable storage is reported only on a write. */ }
  const watched = new Set(entries);
  return {
    has(key) { return Boolean(key) && watched.has(key); },
    set(key, value) {
      if (!key || !storage) throw new Error("无法保存本设备已看标记，请检查浏览器存储权限");
      const next = new Set(watched);
      if (value) next.add(key); else next.delete(key);
      const values = [...next].slice(-MAX_WATCHED_EPISODES);
      storage.setItem(WATCHED_STORAGE_KEY, JSON.stringify(values));
      watched.clear();
      values.forEach(item => watched.add(item));
    },
  };
}
