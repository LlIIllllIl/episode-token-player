const CLOSE_ANIMATION_MS = 240;
const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function findRequiredElement(root, selector) {
  const element = root.querySelector(selector);
  if (!element) {
    throw new Error(`片单抽屉缺少必要节点：${selector}`);
  }
  return element;
}

function canReceiveFocus(element) {
  if (!element || element.disabled || element.isConnected === false || Number(element.tabIndex) < 0) {
    return false;
  }

  if (typeof element.closest === "function" && element.closest("[hidden], [aria-hidden='true']")) {
    return false;
  }

  return typeof element.getClientRects !== "function" || element.getClientRects().length > 0;
}

export function mountLibraryDrawer(root = document, { onOpen } = {}) {
  const drawer = findRequiredElement(root, "#libraryDrawer");
  const dialog = findRequiredElement(root, "#libraryDrawerPanel");
  const openButton = findRequiredElement(root, "#openLibraryButton");
  const closeButton = findRequiredElement(root, "#closeLibraryButton");
  const shell = findRequiredElement(root, ".shell");
  const windowRef = root.defaultView || globalThis;
  let isOpen = false;
  let previousFocus = null;
  let hideTimer = null;
  let focusTimer = null;

  function prefersReducedMotion() {
    return Boolean(windowRef.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  }

  function updateTrigger() {
    openButton.setAttribute("aria-expanded", String(isOpen));
  }

  function restoreFocus() {
    const target = [previousFocus, openButton, root.querySelector("#searchInput")]
      .find(canReceiveFocus);
    target?.focus({ preventScroll: true });
  }

  function finishClose({ restoreFocus: shouldRestoreFocus }) {
    drawer.hidden = true;
    shell.inert = false;
    hideTimer = null;

    if (!shouldRestoreFocus) {
      return;
    }

    if (typeof windowRef.requestAnimationFrame === "function") {
      windowRef.requestAnimationFrame(restoreFocus);
    } else {
      windowRef.setTimeout(restoreFocus, 0);
    }
  }

  function close({ restoreFocus: shouldRestoreFocus = true, immediate = false } = {}) {
    if (!isOpen && drawer.hidden) {
      return false;
    }

    isOpen = false;
    windowRef.clearTimeout(hideTimer);
    windowRef.clearTimeout(focusTimer);
    hideTimer = null;
    focusTimer = null;
    drawer.classList.remove("is-open");
    updateTrigger();

    if (immediate || prefersReducedMotion()) {
      finishClose({ restoreFocus: shouldRestoreFocus });
      return true;
    }

    hideTimer = windowRef.setTimeout(() => {
      if (!isOpen) {
        finishClose({ restoreFocus: shouldRestoreFocus });
      }
    }, CLOSE_ANIMATION_MS);
    return true;
  }

  function open() {
    if (isOpen) {
      closeButton.focus({ preventScroll: true });
      return true;
    }

    isOpen = true;
    previousFocus = root.activeElement;
    windowRef.clearTimeout(hideTimer);
    hideTimer = null;
    drawer.hidden = false;
    shell.inert = true;
    updateTrigger();
    onOpen?.();

    const reveal = () => drawer.classList.add("is-open");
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
    previousFocus = null;
    windowRef.clearTimeout(hideTimer);
    windowRef.clearTimeout(focusTimer);
    hideTimer = null;
    focusTimer = null;
    drawer.classList.remove("is-open");
    drawer.hidden = true;
    shell.inert = false;
    updateTrigger();
  }

  function handleKeydown(event) {
    if (!isOpen) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation?.();
      close();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const focusable = Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR)).filter(canReceiveFocus);
    if (focusable.length === 0) {
      return;
    }

    const currentIndex = focusable.indexOf(root.activeElement);
    const target = event.shiftKey
      ? focusable[currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1]
      : focusable[currentIndex >= focusable.length - 1 ? 0 : currentIndex + 1];
    event.preventDefault();
    target.focus();
  }

  openButton.addEventListener("click", open);
  closeButton.addEventListener("click", () => close());
  drawer.addEventListener("click", (event) => {
    if (event.target === drawer) {
      close();
    }
  });
  root.addEventListener("keydown", handleKeydown);
  updateTrigger();

  return Object.freeze({
    open,
    close,
    reset,
    isOpen: () => isOpen,
  });
}
