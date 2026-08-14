export function resetSearchUi(dom, setSearchMessage) {
  dom.searchResults.innerHTML = "";
  dom.searchResults.classList.add("hidden");
  dom.searchResults.classList.remove("is-loading");
  dom.searchResults.removeAttribute("aria-busy");
  setSearchMessage("");
}

function buildCover(item) {
  const coverWrap = document.createElement("span");
  coverWrap.className = "result-cover";

  if (!item.cover) {
    coverWrap.classList.add("is-empty");
    coverWrap.textContent = "暂无剧照";
    return coverWrap;
  }

  const image = document.createElement("img");
  image.src = item.cover;
  image.alt = `${item.title || "剧集"} 剧照`;
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("error", () => {
    image.remove();
    coverWrap.classList.add("is-empty");
    coverWrap.textContent = "剧照失效";
  });
  coverWrap.appendChild(image);
  return coverWrap;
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

export function renderSearchResults(dom, results, pagination, onSelect, onPage, setSearchMessage) {
  dom.searchResults.innerHTML = "";

  if (!results.length) {
    dom.searchResults.classList.add("hidden");
    setSearchMessage("没捞着，换个关键词再撒一网", "warn");
    return;
  }

  const list = document.createElement("div");
  list.className = "result-list";

  results.forEach((item) => {
    const button = document.createElement("button");
    const body = document.createElement("span");
    const title = document.createElement("span");
    const meta = document.createElement("span");
    const actors = buildActors(item.actors);
    const desc = document.createElement("span");

    button.type = "button";
    button.className = "result-item";
    body.className = "result-body";
    title.className = "result-title";
    meta.className = "result-meta";
    desc.className = "result-desc";
    title.textContent = item.title || "未命名";
    meta.textContent = [item.remark, item.meta].filter(Boolean).join(" · ");
    desc.textContent = item.desc || "";

    body.append(title);
    if (meta.textContent) body.append(meta);
    if (actors) body.append(actors);
    if (desc.textContent) body.append(desc);
    button.append(buildCover(item), body);
    button.addEventListener("click", () => onSelect(item, button));
    list.appendChild(button);
  });

  dom.searchResults.appendChild(list);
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
    button.disabled = busy || button.classList.contains("is-current");
  });
}

export function setResultButtonsBusy(activeButton) {
  document.querySelectorAll(".result-item").forEach((button) => {
    button.disabled = true;
    button.classList.toggle("is-selected", button === activeButton);
  });
}

export function unlockResultButtons() {
  document.querySelectorAll(".result-item").forEach((button) => {
    button.disabled = false;
  });
}
