function setMessage(dom, text, type = "") {
  dom.watchlistMessage.textContent = text || "";
  dom.watchlistMessage.dataset.type = type;
}

function renderEmptyState(list, text, type = "") {
  const documentRef = list.ownerDocument || globalThis.document;

  if (!documentRef?.createElement || typeof list.appendChild !== "function") {
    list.textContent = text;
    return;
  }

  const empty = documentRef.createElement("p");
  empty.className = `collection-empty${type ? ` is-${type}` : ""}`;
  empty.textContent = text;
  list.appendChild(empty);
}

function buildCover(item) {
  const cover = document.createElement("span");
  cover.className = "watchlist-cover";

  if (!item.cover) {
    cover.classList.add("is-empty");
    cover.textContent = "待补剧照";
    return cover;
  }

  const image = document.createElement("img");
  image.src = item.cover;
  image.alt = `${item.dramaName} 剧照`;
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("error", () => {
    image.remove();
    cover.classList.add("is-empty");
    cover.textContent = "剧照失效";
  });
  cover.appendChild(image);
  return cover;
}

function buildWatchlistItem(item, onSelect, onRemove) {
  const row = document.createElement("article");
  const playButton = document.createElement("button");
  const copy = document.createElement("span");
  const title = document.createElement("span");
  const meta = document.createElement("span");
  const removeButton = document.createElement("button");

  row.className = "watchlist-item";
  row.dataset.watchlistId = item.id;
  row.setAttribute("role", "listitem");
  playButton.type = "button";
  playButton.className = "watchlist-play";
  playButton.title = `打开 ${item.dramaName}`;
  playButton.setAttribute("aria-label", `打开待看：${item.dramaName}，从第 1 集开始播放`);
  copy.className = "watchlist-copy";
  title.className = "watchlist-title";
  title.textContent = item.dramaName;
  meta.className = "watchlist-meta";
  meta.textContent = [item.remark, item.meta].filter(Boolean).join(" · ") || "准备找时间看";
  copy.append(title, meta);
  playButton.append(buildCover(item), copy);
  playButton.addEventListener("click", () => onSelect(item, row));

  removeButton.type = "button";
  removeButton.className = "watchlist-remove";
  removeButton.textContent = "×";
  removeButton.title = `移除 ${item.dramaName}`;
  removeButton.setAttribute("aria-label", `移除 ${item.dramaName} 的待看标记`);
  removeButton.addEventListener("click", () => onRemove(item, row));

  row.append(playButton, removeButton);
  return row;
}

export function renderWatchlistToggle(button, active, busy = false) {
  if (!button) {
    return;
  }

  button.disabled = busy;
  button.classList.toggle("is-active", active);
  button.setAttribute("aria-pressed", String(active));
  button.title = active ? "移出待看" : "加入待看";
  button.replaceChildren();

  const icon = document.createElement("span");
  icon.className = "watchlist-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = active ? "★" : "☆";
  const label = document.createElement("span");
  label.className = "watchlist-label";
  label.textContent = active ? "已加入待看" : "加入待看";
  button.append(icon, label);
}

export function renderWatchlistLoading(dom) {
  dom.watchlistSection.classList.remove("hidden");
  dom.watchlistList.innerHTML = "";
  dom.watchlistList.removeAttribute("role");
  dom.watchlistList.classList.add("is-loading");
  dom.watchlistList.setAttribute("aria-busy", "true");
  dom.clearWatchlistButton.classList.add("hidden");
  dom.retryWatchlistButton.classList.add("hidden");
  setMessage(dom, "正在同步…");

  for (let index = 0; index < 2; index += 1) {
    const placeholder = document.createElement("span");
    placeholder.className = "watchlist-placeholder";
    placeholder.setAttribute("aria-hidden", "true");
    dom.watchlistList.appendChild(placeholder);
  }
}

export function renderWatchlistError(dom, message = "待看清单暂时没同步上") {
  dom.watchlistSection.classList.remove("hidden");
  dom.watchlistList.innerHTML = "";
  dom.watchlistList.removeAttribute("role");
  dom.watchlistList.classList.remove("is-loading");
  dom.watchlistList.removeAttribute("aria-busy");
  dom.clearWatchlistButton.classList.add("hidden");
  dom.retryWatchlistButton.classList.remove("hidden");
  dom.retryWatchlistButton.disabled = false;
  renderEmptyState(dom.watchlistList, "暂时无法同步待看清单", "warn");
  setMessage(dom, message, "warn");
}

export function renderWatchlistItems(dom, items, onSelect, onRemove) {
  dom.watchlistList.innerHTML = "";
  dom.watchlistList.classList.remove("is-loading");
  dom.watchlistList.removeAttribute("aria-busy");
  dom.retryWatchlistButton.classList.add("hidden");
  dom.retryWatchlistButton.disabled = false;
  dom.clearWatchlistButton.disabled = false;

  if (items.length === 0) {
    dom.watchlistList.removeAttribute("role");
    dom.clearWatchlistButton.classList.add("hidden");
    dom.watchlistSection.classList.remove("hidden");
    renderEmptyState(dom.watchlistList, "还没有待看的片子");
    setMessage(dom, "从搜索结果加入，想看时随时打开", "");
    return;
  }

  dom.watchlistList.setAttribute("role", "list");
  items.forEach((item) => dom.watchlistList.appendChild(buildWatchlistItem(item, onSelect, onRemove)));
  dom.watchlistSection.classList.remove("hidden");
  dom.clearWatchlistButton.classList.remove("hidden");
  setMessage(dom, `${items.length} 部待看`, "ok");
}

export function setWatchlistBusy(dom, activeRow = null) {
  dom.clearWatchlistButton.disabled = true;
  dom.retryWatchlistButton.disabled = true;
  dom.watchlistList.querySelectorAll("button").forEach((button) => {
    button.disabled = true;
  });
  dom.watchlistList.querySelectorAll(".watchlist-item").forEach((row) => {
    row.classList.toggle("is-selected", row === activeRow);
  });
}

export function unlockWatchlist(dom) {
  dom.clearWatchlistButton.disabled = false;
  dom.retryWatchlistButton.disabled = false;
  dom.watchlistList.querySelectorAll("button").forEach((button) => {
    button.disabled = false;
  });
  dom.watchlistList.querySelectorAll(".watchlist-item").forEach((row) => row.classList.remove("is-selected"));
}

export function setWatchlistStatus(dom, text, type = "") {
  setMessage(dom, text, type);
}

export async function animateWatchlistRemoval(row) {
  if (!row || row.isConnected === false || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  row.classList.add("is-removing");
  await new Promise((resolve) => {
    let fallbackTimer;
    const finish = () => {
      row.removeEventListener("animationend", handleAnimationEnd);
      globalThis.clearTimeout(fallbackTimer);
      resolve();
    };
    const handleAnimationEnd = (event) => {
      if (event.target === row) {
        finish();
      }
    };
    row.addEventListener("animationend", handleAnimationEnd);
    fallbackTimer = globalThis.setTimeout(finish, 280);
  });
}
