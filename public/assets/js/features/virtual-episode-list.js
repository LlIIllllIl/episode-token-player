// Virtualize complete CSS grid rows, not a one-dimensional slice of options.
// The existing .episode-body remains the scroll owner (including in the drawer).
export function mountVirtualEpisodeList(list, {
  count,
  createItem,
  updateItem = () => {},
  onActivate,
  activeIndex = 0,
  threshold = 100,
  overscan = 2,
  scrollElement = list.closest(".episode-body") || list,
} = {}) {
  const doc = list.ownerDocument;
  const win = doc.defaultView;
  const virtual = count >= threshold;
  const rows = new Map();
  const items = new Map();
  let selected = activeIndex;
  let focused = Math.max(0, Math.min(count - 1, activeIndex));
  let columns = 1;
  let rowHeight = 82;
  let gap = 12;
  let viewportHeight = 0;
  let frame = 0;
  let needsMeasure = false;
  let destroyed = false;
  const previousHeight = list.style.height;

  list.classList.toggle("is-virtualized", virtual);

  function indexOf(target) {
    const item = target?.closest?.(".episode-button[data-index]");
    const index = Number(item?.dataset.index);
    return item && list.contains(item) && Number.isInteger(index) && index >= 0 && index < count ? index : -1;
  }

  function decorate(button, index) {
    button.dataset.index = String(index);
    button.setAttribute("aria-posinset", String(index + 1));
    button.setAttribute("aria-setsize", String(count));
    button.tabIndex = index === focused ? 0 : -1;
    updateItem(button, index);
  }

  function makeItem(index) {
    const button = createItem(index);
    decorate(button, index);
    items.set(index, button);
    return button;
  }

  function measure() {
    const style = win.getComputedStyle(list);
    // getComputedStyle resolves auto-fill tracks to pixels on this grid, even
    // when its rows are absolutely positioned. Hidden grids defer measurement.
    if (!list.clientWidth) return false;
    const tracks = style.gridTemplateColumns.split(/\s+/).filter(value => /^\d/.test(value));
    const nextColumns = Math.max(1, tracks.length);
    const nextGap = Number.parseFloat(style.rowGap) || 0;
    const nextHeight = Number.parseFloat(style.getPropertyValue("--episode-row-height")) || 82;
    const changed = columns !== nextColumns || rowHeight !== nextHeight || gap !== nextGap || viewportHeight !== scrollElement.clientHeight;
    columns = nextColumns;
    gap = nextGap;
    rowHeight = nextHeight;
    viewportHeight = scrollElement.clientHeight;
    if (virtual) {
      const height = `${Math.max(0, Math.ceil(count / columns) * (rowHeight + gap) - gap)}px`;
      if (list.style.height !== height) list.style.height = height;
    }
    return changed;
  }

  function listOffset() {
    return list.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top - scrollElement.clientTop + scrollElement.scrollTop;
  }

  function ensureVisible(index) {
    if (index < 0 || index >= count || !list.clientWidth || !scrollElement.clientHeight) return;
    const row = Math.floor(index / columns);
    const button = items.get(index);
    const top = virtual
      ? listOffset() + row * (rowHeight + gap)
      : button?.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top - scrollElement.clientTop + scrollElement.scrollTop;
    const height = virtual ? rowHeight : button?.offsetHeight;
    if (!Number.isFinite(top)) return;
    // Leave room for the focus outline and the active button's 1px transform;
    // scrollTop rounds to pixels while grid geometry can be fractional.
    const inset = 5;
    const bottom = top + height;
    if (top < scrollElement.scrollTop + inset) scrollElement.scrollTop = Math.max(0, Math.floor(top - inset));
    else if (bottom > scrollElement.scrollTop + scrollElement.clientHeight - inset) scrollElement.scrollTop = Math.ceil(bottom - scrollElement.clientHeight + inset);
  }

  function render() {
    if (destroyed) return;
    if (virtual) {
      const stride = rowHeight + gap;
      const rowCount = Math.ceil(count / columns);
      const start = Math.max(0, Math.min(rowCount - 1, Math.floor((scrollElement.scrollTop - listOffset()) / stride) - overscan));
      const end = Math.min(rowCount, start + Math.ceil((scrollElement.clientHeight || 400) / stride) + 2 * overscan + 1);
      const wanted = new Set();
      for (let row = start; row < end; row += 1) wanted.add(row);
      // Keep the roving-tabstop row mounted. Scrolling must not throw keyboard
      // focus onto <body>, and tabbing back in must still reach the last option.
      if (focused >= 0 && focused < count) wanted.add(Math.floor(focused / columns));
      rows.forEach((element, row) => {
        if (wanted.has(row) && Number(element.dataset.columns) === columns) return;
        element.querySelectorAll(".episode-button").forEach(button => items.delete(Number(button.dataset.index)));
        element.remove();
        rows.delete(row);
      });
      let cursor = list.firstChild;
      [...wanted].sort((a, b) => a - b).forEach(row => {
        let element = rows.get(row);
        if (!element) {
          element = doc.createElement("div");
          element.className = "episode-virtual-row";
          element.dataset.columns = String(columns);
          element.setAttribute("role", "presentation");
          for (let index = row * columns; index < Math.min(count, (row + 1) * columns); index += 1) element.appendChild(makeItem(index));
          rows.set(row, element);
        }
        element.style.top = `${row * stride}px`;
        if (element !== cursor) list.insertBefore(element, cursor);
        cursor = element.nextSibling;
      });
    }
    items.forEach(decorate);
  }

  function refresh({ reveal = false } = {}) {
    if (destroyed) return;
    const hadFocus = indexOf(doc.activeElement);
    const changed = measure();
    if (reveal || changed) ensureVisible(selected);
    render();
    // Column changes rebuild rows, so restore the actual focused option without
    // scrolling the page or changing the playing episode.
    if (hadFocus >= 0 && doc.activeElement !== items.get(hadFocus)) items.get(hadFocus)?.focus({ preventScroll: true });
  }

  function schedule(measureLayout) {
    needsMeasure ||= measureLayout;
    if (destroyed || frame) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      if (needsMeasure) refresh();
      else render();
      needsMeasure = false;
    });
  }

  function handleScroll() { schedule(false); }
  function handleResize() { schedule(true); }
  function handleFocus(event) {
    const index = indexOf(event.target);
    if (index < 0 || focused === index) return;
    focused = index;
    items.forEach((button, itemIndex) => { button.tabIndex = itemIndex === focused ? 0 : -1; });
  }
  function handleClick(event) {
    const index = indexOf(event.target);
    if (index < 0 || event.defaultPrevented || items.get(index)?.disabled) return;
    focused = index;
    render();
    onActivate?.(index, event);
  }
  function handleKeydown(event) {
    const index = indexOf(event.target);
    if (index < 0 || event.altKey || event.metaKey) return;
    // 原生按钮会把空格合成为 click，导致当前选集重新走播放流程并重复弹出续播提示。
    // 选集仍使用回车或鼠标激活，空格仅用于避免误触。
    if (event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const rtl = win.getComputedStyle(list).direction === "rtl";
    const deltas = { ArrowLeft: rtl ? 1 : -1, ArrowRight: rtl ? -1 : 1, ArrowUp: -columns, ArrowDown: columns };
    let next;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    else if (Object.hasOwn(deltas, event.key)) next = Math.max(0, Math.min(count - 1, index + deltas[event.key]));
    else return;
    event.preventDefault();
    event.stopPropagation();
    focused = next;
    ensureVisible(next);
    render();
    items.get(next)?.focus({ preventScroll: true });
  }

  if (!virtual) {
    const fragment = doc.createDocumentFragment();
    for (let index = 0; index < count; index += 1) fragment.appendChild(makeItem(index));
    list.appendChild(fragment);
  }
  refresh({ reveal: true });
  scrollElement.addEventListener("scroll", handleScroll, { passive: true });
  list.addEventListener("keydown", handleKeydown);
  list.addEventListener("focusin", handleFocus);
  list.addEventListener("click", handleClick);
  win.addEventListener("resize", handleResize, { passive: true });
  const observer = win.ResizeObserver ? new win.ResizeObserver(handleResize) : null;
  observer?.observe(list);
  if (scrollElement !== list) observer?.observe(scrollElement);

  return {
    refresh,
    setActive(index) {
      if (destroyed) return;
      const changed = selected !== index;
      selected = index;
      if (changed && indexOf(doc.activeElement) < 0) focused = Math.max(0, Math.min(count - 1, index));
      refresh({ reveal: changed });
    },
    update(index) {
      const item = items.get(index);
      if (!destroyed && item) decorate(item, index);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      observer?.disconnect();
      win.cancelAnimationFrame(frame);
      scrollElement.removeEventListener("scroll", handleScroll);
      win.removeEventListener("resize", handleResize);
      list.removeEventListener("keydown", handleKeydown);
      list.removeEventListener("focusin", handleFocus);
      list.removeEventListener("click", handleClick);
      list.classList.remove("is-virtualized");
      list.style.height = previousHeight;
      rows.clear();
      items.clear();
    },
  };
}
