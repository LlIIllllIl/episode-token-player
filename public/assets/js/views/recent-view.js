function setMessage(dom, text, type = "") {
  dom.recentMessage.textContent = text || "";
  dom.recentMessage.dataset.type = type;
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

const RECENT_REMOVE_FALLBACK_MS = 320;

function buildRecentItem(item, onSelect, onRemove) {
  const row = document.createElement("article");
  const jumpButton = document.createElement("button");
  const playMark = document.createElement("span");
  const copy = document.createElement("span");
  const title = document.createElement("span");
  const episode = document.createElement("span");
  const removeButton = document.createElement("button");

  row.className = "recent-item";
  row.dataset.recentId = item.id;
  row.setAttribute("role", "listitem");
  jumpButton.type = "button";
  jumpButton.className = "recent-jump";
  jumpButton.title = `继续播放 ${item.dramaName} ${item.episodeTitle}`;
  jumpButton.setAttribute("aria-label", `继续观看：${item.dramaName}，${item.episodeTitle}`);
  playMark.className = "recent-play-mark";
  playMark.textContent = "▶";
  playMark.setAttribute("aria-hidden", "true");
  copy.className = "recent-copy";
  title.className = "recent-title";
  title.textContent = item.dramaName;
  episode.className = "recent-episode";
  episode.textContent = item.episodeTitle;
  copy.append(title, episode);

  // 播放进度条
  if (item.durationSeconds > 0 && item.progressSeconds > 0) {
    const progress = document.createElement("div");
    progress.className = "recent-progress";

    const progressBar = document.createElement("div");
    progressBar.className = "recent-progress-bar";
    const percentage = Math.max(0, Math.min(100, (item.progressSeconds / item.durationSeconds) * 100));
    progressBar.style.setProperty("--progress-width", `${percentage.toFixed(2)}%`);
    progressBar.setAttribute("role", "progressbar");
    progressBar.setAttribute("aria-valuemin", "0");
    progressBar.setAttribute("aria-valuemax", "100");
    progressBar.setAttribute("aria-valuenow", String(Math.round(percentage)));

    const progressText = document.createElement("span");
    progressText.className = "recent-progress-text";
    progressText.textContent = `${formatTime(item.progressSeconds)} / ${formatTime(item.durationSeconds)}`;

    progress.append(progressBar, progressText);
    copy.appendChild(progress);
  }

  jumpButton.append(playMark, copy);
  jumpButton.addEventListener("click", () => onSelect(item, row));

  removeButton.type = "button";
  removeButton.className = "recent-remove";
  removeButton.textContent = "×";
  removeButton.title = `删除 ${item.dramaName} 的记录`;
  removeButton.setAttribute("aria-label", `删除 ${item.dramaName} 的最近播放记录`);
  removeButton.addEventListener("click", () => onRemove(item, row));

  row.append(jumpButton, removeButton);
  return row;
}

function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export async function animateRecentRemoval(row) {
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
    fallbackTimer = globalThis.setTimeout(finish, RECENT_REMOVE_FALLBACK_MS);
  });
}

export function renderRecentLoading(dom) {
  dom.recentSection.classList.remove("hidden");
  dom.recentList.innerHTML = "";
  dom.recentList.removeAttribute("role");
  dom.recentList.classList.add("is-loading");
  dom.recentList.setAttribute("aria-busy", "true");
  dom.clearRecentButton.classList.add("hidden");
  dom.retryRecentButton.classList.add("hidden");
  setMessage(dom, "正在同步…");

  for (let index = 0; index < 2; index += 1) {
    const placeholder = document.createElement("span");
    placeholder.className = "recent-placeholder";
    placeholder.setAttribute("aria-hidden", "true");
    dom.recentList.appendChild(placeholder);
  }
}

export function renderRecentError(dom, message = "最近播放暂时没同步上") {
  dom.recentSection.classList.remove("hidden");
  dom.recentList.innerHTML = "";
  dom.recentList.removeAttribute("role");
  dom.recentList.classList.remove("is-loading");
  dom.recentList.removeAttribute("aria-busy");
  dom.clearRecentButton.classList.add("hidden");
  dom.retryRecentButton.classList.remove("hidden");
  dom.retryRecentButton.disabled = false;
  renderEmptyState(dom.recentList, "暂时无法同步继续观看记录", "warn");
  setMessage(dom, message, "warn");
}

export function renderRecentPlays(dom, items, onSelect, onRemove) {
  dom.recentList.innerHTML = "";
  dom.recentList.classList.remove("is-loading");
  dom.recentList.removeAttribute("aria-busy");
  dom.retryRecentButton.classList.add("hidden");
  dom.retryRecentButton.disabled = false;
  dom.clearRecentButton.disabled = false;

  if (items.length === 0) {
    dom.recentList.removeAttribute("role");
    dom.clearRecentButton.classList.add("hidden");
    dom.recentSection.classList.remove("hidden");
    renderEmptyState(dom.recentList, "还没有播放记录");
    setMessage(dom, "播放任意一集后会出现在这里", "");
    return;
  }

  dom.recentList.setAttribute("role", "list");
  items.forEach((item) => dom.recentList.appendChild(buildRecentItem(item, onSelect, onRemove)));
  dom.recentSection.classList.remove("hidden");
  dom.clearRecentButton.classList.remove("hidden");
  setMessage(dom, `${items.length} 条已同步`, "ok");
}

export function setRecentBusy(dom, activeRow = null) {
  dom.clearRecentButton.disabled = true;
  dom.retryRecentButton.disabled = true;
  dom.recentList.querySelectorAll("button").forEach((button) => {
    button.disabled = true;
  });
  dom.recentList.querySelectorAll(".recent-item").forEach((row) => {
    row.classList.toggle("is-selected", row === activeRow);
  });
}

export function unlockRecent(dom) {
  dom.clearRecentButton.disabled = false;
  dom.retryRecentButton.disabled = false;
  dom.recentList.querySelectorAll("button").forEach((button) => {
    button.disabled = false;
  });
  dom.recentList.querySelectorAll(".recent-item").forEach((row) => row.classList.remove("is-selected"));
}

export function setRecentStatus(dom, text, type = "") {
  setMessage(dom, text, type);
}
