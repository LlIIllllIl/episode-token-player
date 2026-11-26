const CONTROL_SELECTOR = [
  "button", "a", "input", "select", "textarea", "[contenteditable]", "[role='button']", "[role='slider']",
  "[data-player-control]", "[data-no-gesture]", "media-controls-group", ".vds-controls-group", ".vds-slider", ".vds-menu",
  "media-play-button", "media-fullscreen-button", "media-time-slider", "media-volume-slider",
].join(",");

function isControl(event) {
  return (event.composedPath?.() || [event.target]).some(node => node?.matches?.(CONTROL_SELECTOR));
}

export function isPlayerFullscreen(player) {
  const doc = player.ownerDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement || player.fullscreen || player.hasAttribute("data-fullscreen")
    || player.provider?.video?.webkitDisplayingFullscreen || player.querySelector("video")?.webkitDisplayingFullscreen);
}

// Share click suppression between swipe and long-press. A fresh physical press
// clears it, while keyboard activation (detail=0) is never swallowed.
function createClickGuard(root) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  let target = null;
  let until = 0;
  function handleClick(event) {
    if (!target || Date.now() > until || event.detail === 0) return;
    if (event.target !== target && !target.contains?.(event.target) && !root.contains(event.target)) return;
    target = null;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function handleNewPress() { target = null; }
  doc.addEventListener("click", handleClick, true);
  doc.addEventListener("pointerdown", handleNewPress, true);
  return {
    arm(node) { target = node; until = Date.now() + 900; },
    clear() { target = null; },
    destroy() {
      target = null;
      doc.removeEventListener("click", handleClick, true);
      doc.removeEventListener("pointerdown", handleNewPress, true);
    },
    win,
  };
}

export function mountLongPress(root, { selector, onLongPress, delay = 550, tolerance = 12, isEnabled = () => true } = {}) {
  const guard = createClickGuard(root);
  const win = guard.win;
  let press = null;
  let timer = 0;
  let blocked = false;

  function cancel() {
    win.clearTimeout(timer);
    timer = 0;
    press = null;
  }
  function handleStart(event) {
    if (event.touches.length !== 1) { blocked = true; cancel(); return; }
    if (blocked) return;
    guard.clear();
    cancel();
    const target = selector ? event.target.closest?.(selector) : root;
    if (!target || !root.contains(target) || !isEnabled(target, event)) return;
    const touch = event.touches[0];
    press = { target, id: touch.identifier, x: touch.clientX, y: touch.clientY, fired: false };
    timer = win.setTimeout(() => {
      timer = 0;
      if (!press || !target.isConnected || !isEnabled(target, event)) return;
      press.fired = true;
      guard.arm(target);
      onLongPress?.(target, { clientX: press.x, clientY: press.y, originalEvent: event });
    }, delay);
  }
  function handleMove(event) {
    if (!press) return;
    const touch = [...event.touches].find(point => point.identifier === press.id);
    if (event.touches.length !== 1 || !touch || Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > tolerance) cancel();
  }
  function handleEnd(event) {
    if (press?.fired) {
      guard.arm(press.target);
      if (event.cancelable) event.preventDefault();
    }
    cancel();
    if (event.touches.length === 0) blocked = false;
  }
  function handleCancel() { blocked = false; cancel(); }
  function handleContext(event) {
    if (!press?.fired || !root.contains(event.target)) return;
    event.preventDefault();
  }
  function handleVisibility() { if (root.ownerDocument.hidden) handleCancel(); }

  root.classList.add("has-long-press");
  root.addEventListener("touchstart", handleStart, { passive: true });
  root.addEventListener("touchmove", handleMove, { passive: true });
  root.addEventListener("touchend", handleEnd, { passive: false });
  root.addEventListener("touchcancel", handleCancel, { passive: true });
  root.addEventListener("contextmenu", handleContext);
  win.addEventListener("scroll", cancel, true);
  win.addEventListener("blur", handleCancel);
  root.ownerDocument.addEventListener("visibilitychange", handleVisibility);
  return {
    cancel,
    consume(target) {
      if (press?.target !== target) return;
      win.clearTimeout(timer);
      timer = 0;
      press.fired = true;
      guard.arm(target);
    },
    destroy() {
      cancel();
      guard.destroy();
      root.classList.remove("has-long-press");
      root.removeEventListener("touchstart", handleStart);
      root.removeEventListener("touchmove", handleMove);
      root.removeEventListener("touchend", handleEnd);
      root.removeEventListener("touchcancel", handleCancel);
      root.removeEventListener("contextmenu", handleContext);
      win.removeEventListener("scroll", cancel, true);
      win.removeEventListener("blur", handleCancel);
      root.ownerDocument.removeEventListener("visibilitychange", handleVisibility);
    },
  };
}

export function mountTouchGestures(player, { onSeek, threshold = 48, isEnabled = () => true } = {}) {
  const guard = createClickGuard(player);
  const doc = player.ownerDocument;
  let start = null;
  let blocked = false;
  let feedbackEl = null;
  let feedbackTimer = 0;
  const enabled = () => isEnabled() && !isPlayerFullscreen(player) && !player.closest(".hidden, [hidden], [inert]");
  function showFeedback(delta) {
    if (!feedbackEl) {
      feedbackEl = doc.createElement("div");
      feedbackEl.className = "touch-seek-feedback";
      feedbackEl.setAttribute("aria-live", "polite");
      feedbackEl.setAttribute("data-no-gesture", "true");
      player.appendChild(feedbackEl);
    }
    feedbackEl.textContent = delta > 0 ? `快进 +${delta}s` : `后退 ${delta}s`;
    feedbackEl.classList.add("is-visible");
    guard.win.clearTimeout(feedbackTimer);
    feedbackTimer = guard.win.setTimeout(() => {
      feedbackEl?.classList.remove("is-visible");
    }, 700);
  }
  function cancel() { start = null; }
  function handleStart(event) {
    if (event.touches.length !== 1) { blocked = true; cancel(); return; }
    if (blocked || !enabled() || isControl(event)) return;
    guard.clear();
    const point = event.touches[0];
    start = { id: point.identifier, x: point.clientX, y: point.clientY, claimed: false };
  }
  function handleMove(event) {
    if (!start) return;
    const point = [...event.touches].find(touch => touch.identifier === start.id);
    if (event.touches.length !== 1 || !point || !enabled()) { cancel(); return; }
    const dx = Math.abs(point.clientX - start.x);
    const dy = Math.abs(point.clientY - start.y);
    if (dy > 12 && dy >= dx) { cancel(); return; }
    if (dx >= 16 && dx > dy * 1.6) {
      // Only claim a horizontal gesture that can still cancel native handling.
      if (!event.cancelable) { cancel(); return; }
      start.claimed = true;
      event.preventDefault();
      event.stopPropagation();
    }
  }
  function handleEnd(event) {
    const gesture = start;
    start = null;
    if (!event.touches.length) blocked = false;
    if (!gesture || !enabled()) return;
    const point = [...event.changedTouches].find(touch => touch.identifier === gesture.id);
    if (!point || event.touches.length || !gesture.claimed) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
    guard.arm(player);
    const dx = point.clientX - gesture.x;
    if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(point.clientY - gesture.y) * 1.6) return;
    const media = player.provider?.video || player;
    const current = Number(media.currentTime ?? player.currentTime);
    const duration = Number(media.duration ?? player.duration);
    const state = player.state || player;
    if (!Number.isFinite(current) || !Number.isFinite(duration) || duration <= 0 || state.live || state.canSeek === false) return;
    const delta = dx > 0 ? 10 : -10;
    const next = Math.max(0, Math.min(duration, current + delta));
    showFeedback(delta);
    if (onSeek) onSeek(next, { delta, trigger: event });
    // Reuse Vidstack's request API (including its DOMEvent trigger chain), so
    // the existing HLS seek-recovery capture listener runs before the seek.
    else if (player.remoteControl?.seek) player.remoteControl.seek(next, event);
    else if (!player.hasAttribute("data-media-player")) player.currentTime = next;
  }
  function handleCancel() { blocked = false; cancel(); }
  player.classList.add("has-touch-seek");
  player.addEventListener("touchstart", handleStart, { passive: true });
  player.addEventListener("touchmove", handleMove, { passive: false, capture: true });
  player.addEventListener("touchend", handleEnd, { passive: false, capture: true });
  player.addEventListener("touchcancel", handleCancel, { passive: true });
  player.addEventListener("source-change", handleCancel);
  player.addEventListener("fullscreen-change", handleCancel);
  guard.win.addEventListener("blur", handleCancel);
  return {
    destroy() {
      cancel();
      guard.win.clearTimeout(feedbackTimer);
      feedbackEl?.remove();
      feedbackEl = null;
      guard.destroy();
      player.classList.remove("has-touch-seek");
      player.removeEventListener("touchstart", handleStart);
      player.removeEventListener("touchmove", handleMove, true);
      player.removeEventListener("touchend", handleEnd, true);
      player.removeEventListener("touchcancel", handleCancel);
      player.removeEventListener("source-change", handleCancel);
      player.removeEventListener("fullscreen-change", handleCancel);
      guard.win.removeEventListener("blur", handleCancel);
    },
  };
}

export function mountPullToRefresh(root, {
  onRefresh, isEnabled = () => true, threshold = 84, onError,
  scrollElement = root.closest(".shell") || root.ownerDocument.scrollingElement,
} = {}) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  let start = null;
  let busy = false;
  let destroyed = false;
  let request = null;
  const hint = doc.createElement("div");
  hint.className = "pull-refresh-hint";
  hint.setAttribute("role", "status");
  hint.hidden = true;
  root.prepend(hint);

  function atTop() { return Math.max(win.scrollY || 0, doc.scrollingElement?.scrollTop || 0, scrollElement?.scrollTop || 0) <= 1; }
  function eligible(event) {
    if (!onRefresh || busy || !isEnabled() || !atTop() || isControl(event) || doc.querySelector("dialog[open]")) return false;
    if (event.target.closest?.(".video-frame, .episode-body, .player-source-list, [data-no-pull-refresh]")) return false;
    for (let node = event.target; node && node !== doc.body && node !== scrollElement; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(win.getComputedStyle(node).overflowY)) return false;
    }
    return true;
  }
  function reset() { start = null; if (!busy) hint.hidden = true; }
  function handleStart(event) {
    reset();
    if (event.touches.length !== 1 || !eligible(event)) return;
    const point = event.touches[0];
    start = { id: point.identifier, x: point.clientX, y: point.clientY, distance: 0 };
  }
  function handleMove(event) {
    if (!start) return;
    const point = event.touches[0];
    if (event.touches.length !== 1 || point.identifier !== start.id || !atTop() || !isEnabled()) { reset(); return; }
    const dy = point.clientY - start.y;
    const dx = Math.abs(point.clientX - start.x);
    if (dy < -5 || dx > Math.max(12, dy * 0.6)) { reset(); return; }
    start.distance = Math.max(0, dy);
    if (dy < 20) { hint.hidden = true; return; }
    if (!event.cancelable) { reset(); return; }
    event.preventDefault();
    hint.textContent = dy >= threshold ? "松开刷新" : "下拉刷新";
    hint.hidden = false;
  }
  async function handleEnd(event) {
    const distance = start?.distance || 0;
    reset();
    if (event.touches.length || distance < threshold || !atTop() || !isEnabled() || busy) return;
    if (event.cancelable) event.preventDefault();
    busy = true;
    hint.hidden = false;
    hint.textContent = "正在刷新…";
    request = new win.AbortController();
    try { await onRefresh({ signal: request.signal }); }
    catch (error) { if (!destroyed) onError?.(error); }
    finally { busy = false; request = null; if (!destroyed) hint.hidden = true; }
  }
  root.addEventListener("touchstart", handleStart, { passive: true });
  root.addEventListener("touchmove", handleMove, { passive: false });
  root.addEventListener("touchend", handleEnd, { passive: false });
  root.addEventListener("touchcancel", reset, { passive: true });
  win.addEventListener("blur", reset);
  return {
    destroy() {
      destroyed = true;
      reset();
      request?.abort();
      hint.remove();
      root.removeEventListener("touchstart", handleStart);
      root.removeEventListener("touchmove", handleMove);
      root.removeEventListener("touchend", handleEnd);
      root.removeEventListener("touchcancel", reset);
      win.removeEventListener("blur", reset);
    },
  };
}

export function mountFullscreenButton(player, { container = player.closest(".player-card"), onError } = {}) {
  const doc = player.ownerDocument;
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "player-fullscreen-trigger";
  button.textContent = "全屏播放";
  // No orientation/fullscreen side effects at mount or resize. The request is
  // deliberately synchronous inside the click's transient user activation.
  function handleClick() {
    try {
      const result = typeof player.enterFullscreen === "function" ? player.enterFullscreen()
        : typeof player.requestFullscreen === "function" ? player.requestFullscreen()
          : player.querySelector("video")?.webkitEnterFullscreen?.();
      result?.catch?.(error => onError?.(error));
    } catch (error) { onError?.(error); }
  }
  button.addEventListener("click", handleClick);
  container?.appendChild(button);
  return { button, destroy() { button.removeEventListener("click", handleClick); button.remove(); } };
}
