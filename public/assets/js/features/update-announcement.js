export const UPDATE_ANNOUNCEMENT_COOKIE = "episode-player-update-announcement";
const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;
const CLOSE_ANIMATION_MS = 180;
const ANNOUNCEMENT_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const MAX_ITEMS = 8;

export function readCookieValue(cookieText, name) {
  const prefix = `${name}=`;
  const entry = String(cookieText || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));

  if (!entry) {
    return "";
  }

  try {
    return decodeURIComponent(entry.slice(prefix.length));
  } catch {
    return "";
  }
}

export function hasSeenUpdateAnnouncement(cookieText, announcementId) {
  return readCookieValue(cookieText, UPDATE_ANNOUNCEMENT_COOKIE) === announcementId;
}

export function createUpdateAnnouncementCookie(
  announcementId,
  { secure = false } = {},
) {
  if (!ANNOUNCEMENT_ID_PATTERN.test(String(announcementId || ""))) {
    throw new TypeError("更新公告编号不正确");
  }

  return [
    `${UPDATE_ANNOUNCEMENT_COOKIE}=${encodeURIComponent(announcementId)}`,
    "Path=/",
    `Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
    "SameSite=Lax",
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

function cleanText(value, maxLength) {
  const text = String(value || "").trim();
  return text && text.length <= maxLength ? text : "";
}

export function normalizeUpdateAnnouncement(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }

  const id = cleanText(input.id, 64);
  const label = cleanText(input.label, 80);
  const title = cleanText(input.title, 120);
  const summary = cleanText(input.summary, 500);
  if (!ANNOUNCEMENT_ID_PATTERN.test(id) || !label || !title || !summary || !Array.isArray(input.items)) {
    return null;
  }

  const items = input.items.map((item) => cleanText(item, 200));
  if (items.length > MAX_ITEMS || items.some((item) => !item)) {
    return null;
  }

  return Object.freeze({
    id,
    label,
    title,
    summary,
    items: Object.freeze(items),
  });
}

function findRequiredElement(root, selector) {
  const element = root.querySelector(selector);
  if (!element) {
    throw new Error(`更新公告缺少必要节点：${selector}`);
  }
  return element;
}

function canReceiveFocus(element) {
  if (!element || element.disabled || element.isConnected === false || Number(element.tabIndex) < 0) {
    return false;
  }
  return typeof element.getClientRects !== "function" || element.getClientRects().length > 0;
}

export function mountUpdateAnnouncement(root = document) {
  const overlay = findRequiredElement(root, "#updateAnnouncement");
  const closeButton = findRequiredElement(root, "#updateAnnouncementClose");
  const confirmButton = findRequiredElement(root, "#updateAnnouncementConfirm");
  const label = findRequiredElement(root, "#updateAnnouncementLabel");
  const title = findRequiredElement(root, "#updateAnnouncementTitle");
  const summary = findRequiredElement(root, "#updateAnnouncementSummary");
  const list = findRequiredElement(root, "#updateAnnouncementList");
  const shell = findRequiredElement(root, ".shell");
  const windowRef = root.defaultView || globalThis;
  let isOpen = false;
  let shownAnnouncementId = "";
  let activeAnnouncement = null;
  let previousFocus = null;
  let hideTimer = null;
  let focusTimer = null;

  function getCookieText() {
    try {
      return root.cookie || "";
    } catch {
      return "";
    }
  }

  function rememberAnnouncement() {
    if (!activeAnnouncement) {
      return;
    }

    try {
      root.cookie = createUpdateAnnouncementCookie(activeAnnouncement.id, {
        secure: windowRef.location?.protocol === "https:",
      });
    } catch {
      // Cookie 被浏览器禁用时，shownAnnouncementId 仍可避免当前页面重复弹出。
    }
  }

  function renderAnnouncement(announcement) {
    label.textContent = announcement.label;
    title.textContent = announcement.title;
    summary.textContent = announcement.summary;
    list.replaceChildren(
      ...announcement.items.map((item) => {
        const listItem = root.createElement("li");
        listItem.textContent = item;
        return listItem;
      }),
    );
    list.hidden = announcement.items.length === 0;
  }

  function restoreFocus() {
    const candidates = [
      previousFocus,
      root.querySelector("#searchInput"),
      root.querySelector("#tokenInput"),
      root.querySelector("#backSearchButton"),
      root.querySelector("#logoutButton"),
    ];
    const target = candidates.find(canReceiveFocus);
    target?.focus({ preventScroll: true });
  }

  function finishClose() {
    overlay.hidden = true;
    shell.inert = false;
    hideTimer = null;
    activeAnnouncement = null;

    if (typeof windowRef.requestAnimationFrame === "function") {
      windowRef.requestAnimationFrame(restoreFocus);
    } else {
      windowRef.setTimeout(restoreFocus, 0);
    }
  }

  function dismiss() {
    if (!isOpen) {
      return;
    }

    isOpen = false;
    windowRef.clearTimeout(focusTimer);
    focusTimer = null;
    rememberAnnouncement();
    overlay.classList.remove("is-open");
    const reduceMotion = windowRef.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (reduceMotion) {
      finishClose();
      return;
    }

    hideTimer = windowRef.setTimeout(finishClose, CLOSE_ANIMATION_MS);
  }

  function showAfterAuth(input) {
    const announcement = normalizeUpdateAnnouncement(input);
    if (
      !announcement ||
      isOpen ||
      shownAnnouncementId === announcement.id ||
      hasSeenUpdateAnnouncement(getCookieText(), announcement.id)
    ) {
      return false;
    }

    shownAnnouncementId = announcement.id;
    activeAnnouncement = announcement;
    isOpen = true;
    previousFocus = root.activeElement;
    windowRef.clearTimeout(hideTimer);
    hideTimer = null;
    renderAnnouncement(announcement);
    overlay.hidden = false;
    shell.inert = true;

    const reveal = () => overlay.classList.add("is-open");
    if (typeof windowRef.requestAnimationFrame === "function") {
      windowRef.requestAnimationFrame(reveal);
    } else {
      reveal();
    }
    focusTimer = windowRef.setTimeout(() => {
      focusTimer = null;
      if (isOpen) {
        closeButton.focus({ preventScroll: true });
      }
    }, 0);
    return true;
  }

  function reset() {
    isOpen = false;
    shownAnnouncementId = "";
    activeAnnouncement = null;
    previousFocus = null;
    windowRef.clearTimeout(hideTimer);
    windowRef.clearTimeout(focusTimer);
    hideTimer = null;
    focusTimer = null;
    overlay.classList.remove("is-open");
    overlay.hidden = true;
    shell.inert = false;
  }

  function handleKeydown(event) {
    if (!isOpen) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const focusable = [closeButton, confirmButton];
    const currentIndex = focusable.indexOf(root.activeElement);
    const target = event.shiftKey
      ? focusable[currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1]
      : focusable[currentIndex >= focusable.length - 1 ? 0 : currentIndex + 1];
    event.preventDefault();
    target.focus();
  }

  closeButton.addEventListener("click", () => dismiss());
  confirmButton.addEventListener("click", () => dismiss());
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) {
      dismiss();
    }
  });
  root.addEventListener("keydown", handleKeydown);

  return Object.freeze({ dismiss, reset, showAfterAuth });
}
