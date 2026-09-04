// 对话内搜片结果的 DOM 构建：卡片列表、分页控件、分页忙态。
// 纯渲染，不持有请求状态；翻页与播放通过回调交回调用方。

// 服务端 normalizeSearchPagination 的镜像实现（src/server/services/ai-chat-service.js）。
// 服务端是 CommonJS、客户端是浏览器 ESM，无法共享同一份代码，
// 由 test/mascot-chat-client.test.js 的一致性测试锁定两者规则不漂移。
export function normalizeChatPagination(value) {
  if (!value || typeof value !== "object") {
    return null;
  }

  const currentPage = Number(value.currentPage || 1);
  const rawTotalPages = Number(value.totalPages || currentPage);
  const totalPages = Number.isSafeInteger(rawTotalPages) && rawTotalPages >= currentPage
    ? rawTotalPages
    : currentPage;
  const normalizeTarget = (target) => {
    const page = Number(target?.page);
    const url = String(target?.url || "").trim();
    return Number.isSafeInteger(page) && page > 0 && url ? { page, url } : null;
  };
  const previous = normalizeTarget(value.previous);
  const next = normalizeTarget(value.next);

  if (!Number.isSafeInteger(currentPage) || currentPage < 1 || (totalPages <= 1 && !previous && !next)) {
    return null;
  }

  return { currentPage, totalPages, previous, next };
}

function buildChatPagination(root, pagination, onPage) {
  const normalized = normalizeChatPagination(pagination);
  if (!normalized) {
    return null;
  }

  const nav = root.createElement("nav");
  const status = root.createElement("span");
  const controls = root.createElement("span");
  nav.className = "mascot-chat-pagination";
  nav.setAttribute("aria-label", "搜片结果分页");
  status.className = "mascot-chat-pagination-status";
  status.textContent = `第 ${normalized.currentPage} / ${normalized.totalPages} 页`;
  controls.className = "mascot-chat-pagination-controls";

  [["←", normalized.previous, "上一页"], ["→", normalized.next, "下一页"]].forEach(([label, target, title]) => {
    const button = root.createElement("button");
    button.type = "button";
    button.className = "mascot-chat-page-button";
    button.textContent = label;
    button.title = title;
    button.setAttribute("aria-label", title);
    button.disabled = !target;
    if (target) {
      button.addEventListener("click", () => onPage(target));
    }
    controls.append(button);
  });

  nav.append(status, controls);
  return nav;
}

// 翻页请求期间禁用按钮，并把原始 disabled 记在 dataset 上，
// 请求结束后恢复，避免把「已无上一页」的按钮误启用。
export function setChatPaginationBusy(section, busy) {
  section?.querySelectorAll(".mascot-chat-page-button").forEach((button) => {
    if (busy) {
      button.dataset.chatPaginationDisabled = String(button.disabled);
      button.disabled = true;
    } else {
      button.disabled = button.dataset.chatPaginationDisabled === "true";
      delete button.dataset.chatPaginationDisabled;
    }
  });
}

// 搜索结果卡片列表：点击后直接使用搜片结果里的详情地址进入播放。
export function createResultsElement(root, items, onPick, pagination, onPage) {
  const section = root.createElement("div");
  const list = root.createElement("div");
  section.className = "mascot-chat-results";
  list.className = "mascot-chat-result-list";
  (items || []).forEach((entry) => {
    const card = root.createElement("button");
    card.type = "button";
    card.className = "mascot-chat-result-card";

    if (entry.cover) {
      const cover = root.createElement("img");
      cover.className = "mascot-chat-result-cover";
      cover.src = entry.cover;
      cover.alt = "";
      cover.loading = "lazy";
      cover.referrerPolicy = "no-referrer";
      card.append(cover);
    }

    const info = root.createElement("span");
    info.className = "mascot-chat-result-info";
    const title = root.createElement("strong");
    title.className = "mascot-chat-result-title";
    title.textContent = entry.title || "未知剧名";
    info.append(title);
    if (entry.channelName || entry.sourceName || entry.meta || entry.remark) {
      const meta = root.createElement("span");
      meta.className = "mascot-chat-result-meta";
      meta.textContent = [entry.channelName || entry.sourceName, entry.meta, entry.remark]
        .filter(Boolean)
        .join(" · ");
      info.append(meta);
    }
    const actors = String(entry.actors || "").replace(/^主演[：:]\s*/, "").trim();
    if (actors) {
      const actorsLine = root.createElement("span");
      actorsLine.className = "mascot-chat-result-actors";
      actorsLine.textContent = `主演：${actors}`;
      info.append(actorsLine);
    }
    card.append(info);
    card.addEventListener("click", () => onPick(entry));
    list.append(card);
  });
  section.append(list);
  const paginationElement = buildChatPagination(root, pagination, onPage);
  if (paginationElement) {
    section.append(paginationElement);
  }
  return section;
}
