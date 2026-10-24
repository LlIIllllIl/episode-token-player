import { copyAddress, mountContextMenu, safeActionUrl } from "../features/context-menu.js?v=ui-enhancements-20260908";

const searchLifecycles = new WeakMap();

export function destroySearchResults(dom) {
  searchLifecycles.get(dom.searchResults)?.forEach(dispose => dispose());
  searchLifecycles.delete(dom.searchResults);
}

function clearSearchLoading(dom) {
  dom.searchResults.classList.remove("is-loading");
  dom.searchResults.removeAttribute("aria-busy");
}

export function resetSearchUi(dom, setSearchMessage) {
  destroySearchResults(dom);
  dom.searchResults.innerHTML = "";
  dom.searchResults.classList.add("hidden");
  dom.searchResults.classList.remove("is-loading");
  dom.searchResults.removeAttribute("aria-busy");
  setSearchMessage("");
}

function buildCover(item, disposers) {
  const coverWrap = document.createElement("span");
  coverWrap.className = "result-cover";

  if (!item.cover) {
    coverWrap.classList.add("is-empty");
    coverWrap.textContent = "暂无剧照";
    return coverWrap;
  }

  const image = document.createElement("img");
  let disposed = false;
  let settled = false;
  image.alt = `${item.title || "剧集"} 剧照`;
  image.loading = "lazy";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  coverWrap.classList.add("is-loading");
  function loaded() {
    if (disposed || settled) return;
    settled = true;
    coverWrap.classList.remove("is-loading");
    coverWrap.classList.add("is-loaded");
  }
  function failed() {
    if (disposed || settled) return;
    settled = true;
    image.remove();
    coverWrap.classList.remove("is-loading");
    coverWrap.classList.add("is-empty");
    coverWrap.textContent = "剧照失效";
  }
  image.addEventListener("load", loaded);
  image.addEventListener("error", failed);
  coverWrap.appendChild(image);
  image.src = item.cover;
  // Cached images can finish before a later render frame. A complete image
  // with no natural width is a failure, not an invisible permanent skeleton.
  if (image.complete) queueMicrotask(() => image.naturalWidth > 0 ? loaded() : failed());
  disposers.push(() => {
    disposed = true;
    image.removeEventListener("load", loaded);
    image.removeEventListener("error", failed);
  });
  return coverWrap;
}

export function renderSearchLoading(dom, message = "正在搜索…") {
  destroySearchResults(dom);
  dom.searchResults.replaceChildren();
  dom.searchResults.classList.remove("hidden");
  dom.searchResults.classList.add("is-loading");
  dom.searchResults.setAttribute("aria-busy", "true");
  const status = document.createElement("p");
  status.className = "enhancement-loading-status";
  status.setAttribute("role", "status");
  status.textContent = message;
  const list = document.createElement("div");
  list.className = "result-list";
  list.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 6; index += 1) {
    const card = document.createElement("div");
    const cover = document.createElement("span");
    const lines = document.createElement("span");
    card.className = "result-item result-skeleton";
    cover.className = "result-cover";
    lines.className = "result-skeleton-lines";
    card.append(cover, lines);
    list.appendChild(card);
  }
  dom.searchResults.append(status, list);
}

function buildActors(actorsText) {
  const cleanActors = String(actorsText || "").replace(/^主演[：:]\s*/, "").trim();

  if (!cleanActors) {
    return null;
  }

  const actors = document.createElement("span");
  const label = document.createElement("strong");
  const names = document.createElement("span");

  actors.className = "result-actors";
  label.textContent = "主演";
  names.textContent = cleanActors;
  actors.append(label, names);

  return actors;
}

function buildPageButton(label, target, onPage, options = {}) {
  const button = document.createElement("button");

  button.type = "button";
  button.className = `result-page-button${options.current ? " is-current" : ""}`;
  button.textContent = label;
  button.title = options.title || "";

  if (options.label) {
    button.setAttribute("aria-label", options.label);
  }

  if (options.current) {
    button.disabled = true;
    button.setAttribute("aria-current", "page");
  } else if (!target?.url) {
    button.disabled = true;
  } else {
    button.addEventListener("click", () => onPage(target));
  }

  return button;
}

function getVisiblePages(pages, currentPage) {
  if (pages.length <= 7) {
    return pages;
  }

  const lastPage = pages.at(-1)?.page;
  const visibleNumbers = new Set([1, lastPage, currentPage - 2, currentPage - 1, currentPage, currentPage + 1, currentPage + 2]);
  const visiblePages = pages.filter((item) => visibleNumbers.has(item.page));
  const output = [];

  visiblePages.forEach((item, index) => {
    if (index > 0 && item.page - visiblePages[index - 1].page > 1) {
      output.push(null);
    }
    output.push(item);
  });

  return output;
}

function buildPagination(pagination, onPage) {
  const currentPage = Number(pagination?.currentPage || 1);
  const totalPages = Number(pagination?.totalPages || currentPage);
  const pages = Array.isArray(pagination?.pages) ? pagination.pages : [];

  if (totalPages <= 1 && !pagination?.previous && !pagination?.next) {
    return null;
  }

  const nav = document.createElement("nav");
  const status = document.createElement("span");
  const controls = document.createElement("div");

  nav.className = "result-pagination";
  nav.setAttribute("aria-label", "搜索结果分页");
  status.className = "result-pagination-status";
  status.textContent = `第 ${currentPage} / ${totalPages} 页`;
  controls.className = "result-pagination-controls";
  controls.appendChild(
    buildPageButton("←", pagination.previous, onPage, {
      label: "上一页",
      title: "上一页",
    }),
  );

  getVisiblePages(pages, currentPage).forEach((item) => {
    if (!item) {
      const ellipsis = document.createElement("span");
      ellipsis.className = "result-page-ellipsis";
      ellipsis.textContent = "…";
      ellipsis.setAttribute("aria-hidden", "true");
      controls.appendChild(ellipsis);
      return;
    }

    controls.appendChild(
      buildPageButton(String(item.page), item, onPage, {
        current: item.current || item.page === currentPage,
        label: item.page === currentPage ? `第 ${item.page} 页，当前页` : `前往第 ${item.page} 页`,
      }),
    );
  });

  controls.appendChild(
    buildPageButton("→", pagination.next, onPage, {
      label: "下一页",
      title: "下一页",
    }),
  );
  nav.append(status, controls);
  return nav;
}

function buildWatchlistButton(item, active, onToggle) {
  const button = document.createElement("button");
  const icon = document.createElement("span");
  const label = document.createElement("span");

  button.type = "button";
  button.className = "watchlist-toggle result-watchlist-toggle";
  button.dataset.watchlistUrl = item.detailUrl || "";
  button.setAttribute("aria-pressed", String(active));
  button.title = active ? "移出待看" : "加入待看";
  icon.className = "watchlist-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = active ? "★" : "☆";
  label.className = "watchlist-label";
  label.textContent = active ? "已加入" : "待看";
  button.append(icon, label);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onToggle(item, button);
  });
  return button;
}

export function renderSearchResults(
  dom,
  results,
  pagination,
  onSelect,
  onPage,
  setSearchMessage,
  options = {},
) {
  destroySearchResults(dom);
  clearSearchLoading(dom);
  dom.searchResults.innerHTML = "";
  const disposers = [];
  searchLifecycles.set(dom.searchResults, disposers);

  if (!results.length) {
    dom.searchResults.classList.add("hidden");
    setSearchMessage("没捞着，换个关键词再撒一网", "warn");
    return;
  }

  const list = document.createElement("div");
  list.className = "result-list";

  results.forEach((item, index) => {
    const article = document.createElement("article");
    const playButton = document.createElement("button");
    const body = document.createElement("span");
    const title = document.createElement("span");
    const meta = document.createElement("span");
    const actors = buildActors(item.actors);
    const desc = document.createElement("span");

    article.className = "result-item";
    article.dataset.index = String(index);
    playButton.type = "button";
    playButton.className = "result-play";
    body.className = "result-body";
    title.className = "result-title";
    meta.className = "result-meta";
    desc.className = "result-desc";
    title.textContent = item.title || "未命名";
    meta.textContent = [item.channelName || item.sourceName, item.remark, item.meta]
      .filter(Boolean)
      .join(" · ");
    desc.textContent = item.desc || "";

    body.append(title);
    if (meta.textContent) body.append(meta);
    if (actors) body.append(actors);
    if (desc.textContent) body.append(desc);
    playButton.append(buildCover(item, disposers), body);
    playButton.addEventListener("click", () => onSelect(item, playButton));
    article.append(
      playButton,
      buildWatchlistButton(
        item,
        options.isWatchlisted?.(item.detailUrl) || false,
        options.onToggleWatchlist || (() => {}),
      ),
    );
    list.appendChild(article);
  });

  dom.searchResults.appendChild(list);
  const menu = mountContextMenu(list, {
    selector: ".result-play",
    isEnabled: button => !button.disabled && dom.searchResults.getAttribute("aria-busy") !== "true",
    onError: error => setSearchMessage(error.message || "操作失败", "warn"),
    onMessage: message => setSearchMessage(message, "ok"),
    getItems(button) {
      const article = button.closest(".result-item");
      const item = results[Number(article.dataset.index)];
      const watchlistButton = article.querySelector(".result-watchlist-toggle");
      const active = options.isWatchlisted?.(item.detailUrl) ?? watchlistButton.getAttribute("aria-pressed") === "true";
      const url = safeActionUrl(item.detailUrl);
      return [
        {
          label: active ? "已加入待看" : "加入待看",
          disabled: active || !options.onToggleWatchlist || watchlistButton.disabled,
          run: () => options.onToggleWatchlist(item, watchlistButton),
        },
        { label: "复制地址", disabled: !url, run: async () => { await copyAddress(url, list.ownerDocument); return "地址已复制"; } },
      ];
    },
  });
  disposers.push(() => menu.destroy());
  const paginationElement = buildPagination(pagination, onPage);
  if (paginationElement) {
    dom.searchResults.appendChild(paginationElement);
  }
  dom.searchResults.classList.remove("hidden");
  const currentPage = Number(pagination?.currentPage || 1);
  const totalPages = Number(pagination?.totalPages || currentPage);
  const pageText = totalPages > 1 ? ` · 第 ${currentPage}/${totalPages} 页` : "";
  setSearchMessage(`本页找到 ${results.length} 个结果${pageText}`, "ok");
}

export function setSearchResultsBusy(dom, busy) {
  dom.searchResults.classList.toggle("is-loading", busy);
  dom.searchResults.setAttribute("aria-busy", String(busy));
  dom.searchResults.querySelectorAll("button").forEach((button) => {
    button.disabled = busy || button.classList.contains("is-current") || button.dataset.watchlistBusy === "true";
  });
}

export function setResultButtonsBusy(activeButton) {
  document.querySelectorAll(".result-item").forEach((item) => {
    item.classList.toggle("is-selected", item.querySelector(".result-play") === activeButton);
    item.querySelectorAll("button").forEach((button) => {
      button.disabled = true;
    });
  });
}

export function unlockResultButtons() {
  document.querySelectorAll(".result-item").forEach((item) => {
    item.classList.remove("is-selected");
    item.querySelectorAll("button").forEach((button) => {
      button.disabled = button.dataset.watchlistBusy === "true";
    });
  });
}
