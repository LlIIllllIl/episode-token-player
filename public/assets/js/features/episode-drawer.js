let drawerSerial = 0;
const mountedDrawers = new WeakMap();
const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex='-1'])";

// Move the original playlist only while open. Its IDs, event handlers, source
// tabs and virtual-list scroll owner stay intact; no cloneNode or innerHTML.
export function mountEpisodeDrawer(dom, { mediaQuery = "(max-width: 639px), (max-height: 500px) and (pointer: coarse)", onOpen, onClose } = {}) {
  const card = dom.episodeList.closest(".playlist-card");
  if (!card) return { open: () => false, close() {}, isOpen: () => false, destroy() {} };
  mountedDrawers.get(card)?.destroy();
  const doc = card.ownerDocument;
  const win = doc.defaultView;
  const parent = card.parentNode;
  const placeholder = doc.createComment("episode playlist position");
  parent.insertBefore(placeholder, card);
  const originalHidden = card.hidden;
  const originalDisplay = card.style.display;
  const drawer = doc.createElement("dialog");
  drawer.className = "episode-drawer";
  drawer.id = `episode-drawer-${++drawerSerial}`;
  drawer.setAttribute("aria-label", "选集");
  drawer.setAttribute("aria-modal", "true");
  const closeButton = doc.createElement("button");
  closeButton.type = "button";
  closeButton.className = "episode-drawer-close";
  closeButton.textContent = "关闭选集";
  drawer.appendChild(closeButton);
  doc.body.appendChild(drawer);
  const trigger = doc.createElement("button");
  trigger.type = "button";
  trigger.className = "episode-drawer-trigger";
  trigger.textContent = "打开选集";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-controls", drawer.id);
  trigger.setAttribute("aria-expanded", "false");
  parent.insertBefore(trigger, placeholder);
  const query = win.matchMedia(mediaQuery);
  // Native modal dialogs supply inert background behavior and focus containment.
  // Browsers without showModal keep the inline playlist rather than a fake modal.
  const supported = typeof drawer.showModal === "function";
  let opened = false;
  let previousFocus = null;
  let oldOverflow = null;
  let destroyed = false;

  function updateInline() {
    const mobile = supported && query.matches;
    trigger.hidden = !mobile;
    card.hidden = originalHidden || (mobile && !opened);
    // Existing .playlist-card { display:flex } can override UA [hidden]. Keep
    // this enhancement safe even if the integrating stylesheet is not loaded.
    card.style.display = card.hidden ? "none" : originalDisplay;
  }
  function returnCard() {
    placeholder.parentNode?.insertBefore(card, placeholder.nextSibling);
    card.classList.remove("in-episode-drawer");
  }
  function close({ restoreFocus = true } = {}) {
    if (!opened) return false;
    const focusedInDrawer = drawer.contains(doc.activeElement);
    opened = false;
    if (drawer.open) drawer.close();
    returnCard();
    if (oldOverflow !== null) doc.body.style.overflow = oldOverflow;
    oldOverflow = null;
    trigger.setAttribute("aria-expanded", "false");
    updateInline();
    if (restoreFocus) {
      const target = query.matches ? trigger : (previousFocus?.isConnected && !previousFocus.hidden ? previousFocus : null);
      if (target && target.getClientRects().length) target.focus({ preventScroll: true });
      else if (focusedInDrawer) card.querySelector('[tabindex="0"], button:not([disabled])')?.focus({ preventScroll: true });
    }
    onClose?.();
    return true;
  }
  function open() {
    if (destroyed || !supported || !query.matches || opened) return false;
    previousFocus = doc.activeElement;
    opened = true;
    card.hidden = false;
    card.style.display = originalDisplay;
    card.classList.add("in-episode-drawer");
    drawer.appendChild(card);
    try { drawer.showModal(); }
    catch {
      opened = false;
      returnCard();
      updateInline();
      return false;
    }
    oldOverflow = doc.body.style.overflow;
    doc.body.style.overflow = "hidden";
    trigger.setAttribute("aria-expanded", "true");
    closeButton.focus({ preventScroll: true });
    // The existing row observer sees the new width. Integrators can additionally
    // call refreshEpisodeLayout here to reveal the current episode on every open.
    onOpen?.();
    return true;
  }
  function handleCancel(event) { event.preventDefault(); close(); }
  function handleClose() { close(); }
  function handleBackdrop(event) {
    if (event.target !== drawer) return;
    const rect = drawer.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
  }
  function handleKeydown(event) {
    // A context menu inside the dialog owns Escape first (its handler is on
    // document). Closing the entire drawer here would discard its focus return.
    if (!opened || event.defaultPrevented || drawer.querySelector('[role="menu"]')) return;
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    if (event.key !== "Tab") return;
    const focusable = [...drawer.querySelectorAll(FOCUSABLE)].filter(element => element.getClientRects().length && !element.closest("[hidden], [inert]"));
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && (doc.activeElement === first || !drawer.contains(doc.activeElement))) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && (doc.activeElement === last || !drawer.contains(doc.activeElement))) {
      event.preventDefault(); first?.focus();
    }
  }
  function handleResize() {
    if (!query.matches) close();
    updateInline();
  }
  function handleTrigger() { open(); }
  function handleCloseButton() { close(); }
  trigger.addEventListener("click", handleTrigger);
  closeButton.addEventListener("click", handleCloseButton);
  drawer.addEventListener("cancel", handleCancel);
  drawer.addEventListener("close", handleClose);
  drawer.addEventListener("click", handleBackdrop);
  drawer.addEventListener("keydown", handleKeydown);
  if (query.addEventListener) query.addEventListener("change", handleResize);
  else query.addListener(handleResize);
  win.addEventListener("resize", handleResize, { passive: true });
  updateInline();
  const controller = {
    open,
    close,
    isOpen: () => opened,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      close({ restoreFocus: false });
      returnCard();
      card.hidden = originalHidden;
      card.style.display = originalDisplay;
      if (query.removeEventListener) query.removeEventListener("change", handleResize);
      else query.removeListener(handleResize);
      win.removeEventListener("resize", handleResize);
      trigger.removeEventListener("click", handleTrigger);
      closeButton.removeEventListener("click", handleCloseButton);
      drawer.removeEventListener("cancel", handleCancel);
      drawer.removeEventListener("close", handleClose);
      drawer.removeEventListener("click", handleBackdrop);
      drawer.removeEventListener("keydown", handleKeydown);
      trigger.remove();
      drawer.remove();
      placeholder.remove();
      mountedDrawers.delete(card);
    },
  };
  mountedDrawers.set(card, controller);
  return controller;
}
