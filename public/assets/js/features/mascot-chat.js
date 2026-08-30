const PERSONAS = Object.freeze({
  sulong: Object.freeze({
    name: "素龙",
    title: "和素龙聊聊",
    avatar: "/assets/img/decor/sulong-mascot-v3.webp",
    greeting: "嘿，来都来了。今天想聊音乐、片子，还是你刚刚遇到的事？",
    placeholder: "跟素龙说点什么…",
  }),
  pangbao: Object.freeze({
    name: "胖宝",
    title: "和胖宝聊聊",
    avatar: "/assets/img/decor/pangbao-mascot-v4.webp",
    greeting: "我在。想聊一首歌、一部片，或只是把今天的心情说出来，都可以。",
    placeholder: "跟胖宝说点什么…",
  }),
});

import { renderMarkdownInto } from "./mascot-markdown.js";

const MAX_MESSAGES = 24;
const MAX_HISTORY_CHARS = 15000;
const MAX_HISTORY_IMAGES = 4;
const MAX_HISTORY_IMAGE_CHARS = 12 * 1024 * 1024;
const MAX_RESPONSE_IMAGE_CHARS = 8 * 1024 * 1024;
const MAX_IMAGE_DATA_CHARS = 8 * 1024 * 1024;
const MAX_RESPONSE_CHARS = 3000;
const MAX_SSE_BUFFER_CHARS = 10 * 1024 * 1024;
// 搜索接口本身已按页返回；这里仅保留一个异常响应保护值，避免超大响应撑爆内存。
const MAX_HISTORY_RESULTS = 50;
const FOCUSABLE_SELECTOR = [
  "button:not([disabled]):not([hidden])",
  "textarea:not([disabled])",
  "[href]",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function findRequired(root, selector) {
  const element = root.querySelector(selector);
  if (!element) {
    throw new Error(`角色对话框缺少必要节点：${selector}`);
  }
  return element;
}

function normalizeHistory(input) {
  if (!Array.isArray(input)) {
    return [];
  }
  return input
    .filter((message) => (
      message &&
      (message.role === "user" || message.role === "assistant") &&
      typeof message.content === "string" &&
      message.content.trim()
    ))
    .slice(-(MAX_MESSAGES - 1))
    .map((message) => ({
      role: message.role,
      content: message.content.trim(),
    }));
}

// 与后端总字符限制对齐：超出预算时移除最旧的完整轮次，
// 保证后续发送不会被 400 拒绝。
function trimHistoryToBudget(history) {
  let totalCharacters = history.reduce((sum, message) => sum + message.content.length, 0);
  while (history.length > 0 && totalCharacters > MAX_HISTORY_CHARS) {
    totalCharacters -= history[0].content.length;
    history.shift();
  }
  return history;
}

// 图片不是文本预算的一部分，单独限制每个角色的 Base64 总量，避免聊天历史
// 在页面内存中长期累积大图。优先保留最近的图片。
function trimHistoryImages(history) {
  let remaining = MAX_HISTORY_IMAGE_CHARS;

  for (let messageIndex = history.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = history[messageIndex];
    if (!Array.isArray(message?.images)) {
      continue;
    }

    const candidates = message.images.slice(-MAX_HISTORY_IMAGES);
    const kept = [];
    for (let imageIndex = candidates.length - 1; imageIndex >= 0; imageIndex -= 1) {
      const src = candidates[imageIndex];
      if (typeof src !== "string" || !src || src.length > remaining) {
        continue;
      }
      kept.unshift(src);
      remaining -= src.length;
    }

    if (kept.length > 0) {
      message.images = kept.slice(-MAX_HISTORY_IMAGES);
    } else {
      delete message.images;
    }
  }

  return history;
}

function createMessageElement(root, message, { streaming = false } = {}) {
  const item = root.createElement("article");
  item.className = `mascot-chat-message is-${message.role}`;
  if (streaming) {
    item.classList.add("is-streaming");
  }

  const label = root.createElement("span");
  label.className = "mascot-chat-message-label";
  label.textContent = message.role === "user" ? "你" : "";

  const bubble = root.createElement("p");
  bubble.className = "mascot-chat-message-bubble";
  bubble.textContent = message.content;
  // 纯图/纯卡片消息没有正文：隐藏空气泡，只渲染媒体。
  bubble.hidden = !String(message.content || "").trim();

  item.append(label, bubble);

  (message.images || []).forEach((src) => {
    const figure = root.createElement("figure");
    figure.className = "mascot-chat-image";
    const img = root.createElement("img");
    img.src = src;
    img.alt = "AI 生成的图片";
    img.loading = "lazy";
    figure.append(img);
    item.append(figure);
  });

  return { item, bubble };
}

function normalizeChatPagination(value) {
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

// 搜索结果卡片列表：点击后直接使用搜片结果里的详情地址进入播放。
function createResultsElement(root, items, onPick, pagination, onPage) {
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

function scrollToLatest(container, behavior = "smooth") {
  container.scrollTo({ top: container.scrollHeight, behavior });
}

function parseSseBlock(block) {
  let event = "message";
  const dataLines = [];
  String(block || "").split("\n").forEach((line) => {
    if (line.startsWith("event:")) {
      event = line.slice("event:".length).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trimStart());
    }
  });

  if (dataLines.length === 0) {
    return null;
  }

  let data;
  try {
    data = JSON.parse(dataLines.join("\n"));
  } catch {
    throw new Error("AI 回应格式不正确，请重试");
  }
  return { event, data };
}

async function consumeSse(response, handlers) {
  if (!response.body) {
    throw new Error("浏览器没有收到 AI 回应");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      if (buffer.length > MAX_SSE_BUFFER_CHARS) {
        throw new Error("AI 回应过大，已停止接收");
      }
      buffer = buffer.replace(/\r\n/g, "\n");

      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const packet = parseSseBlock(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        if (packet) {
          handlers[packet.event]?.(packet.data);
        }
        boundary = buffer.indexOf("\n\n");
      }

      if (done) {
        break;
      }
    }

    if (buffer.trim()) {
      const packet = parseSseBlock(buffer);
      if (packet) {
        handlers[packet.event]?.(packet.data);
      }
    }
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function readErrorMessage(response) {
  const data = await response.json().catch(() => ({}));
  return String(data.message || "AI 对话暂时不可用");
}

function canReceiveFocus(element) {
  return Boolean(element && !element.disabled && !element.hidden && element.isConnected);
}

export function mountMascotChat({ root = document, apiRequest, canOpen = () => true } = {}) {
  if (typeof apiRequest !== "function") {
    throw new TypeError("角色对话框需要 apiRequest");
  }

  const overlay = findRequired(root, "#mascotChat");
  const dialog = findRequired(root, "#mascotChatDialog");
  const avatar = findRequired(root, "#mascotChatAvatar");
  const title = findRequired(root, "#mascotChatTitle");
  const status = findRequired(root, "#mascotChatStatus");
  const messagesElement = findRequired(root, "#mascotChatMessages");
  const form = findRequired(root, "#mascotChatForm");
  const input = findRequired(root, "#mascotChatInput");
  const sendButton = findRequired(root, "#mascotChatSend");
  const stopButton = findRequired(root, "#mascotChatStop");
  const closeButton = findRequired(root, "#mascotChatClose");
  const newButton = findRequired(root, "#mascotChatNew");
  const shell = findRequired(root, ".shell");
  const windowRef = root.defaultView || globalThis;
  // 历史只存内存：对话框开关、切换角色都保留（含图片），
  // 刷新或关闭标签页即清空；不做跨会话持久化。
  const histories = new Map(Object.keys(PERSONAS).map((persona) => [persona, []]));
  let activePersona = "sulong";
  let isOpen = false;
  let isBusy = false;
  let previousFocus = null;
  let requestController = null;
  let pageController = null;
  let revealFrame = 0;
  let focusTimer = null;
  let inputUiFrame = 0;
  let isComposing = false;
  const usesCompactComposer = Boolean(windowRef.matchMedia?.("(max-width: 640px)").matches);

  function setStatus(text, type = "") {
    status.textContent = text || "";
    status.dataset.type = type;
  }

  function pruneRenderedHistoryImages(history) {
    const retainedSources = new Set(
      history.flatMap((message) => (Array.isArray(message.images) ? message.images : [])),
    );
    messagesElement.querySelectorAll(".mascot-chat-image img").forEach((image) => {
      const src = image.getAttribute("src") || "";
      if (!retainedSources.has(src)) {
        image.closest(".mascot-chat-image")?.remove();
      }
    });
  }

  function setChatPaginationBusy(section, busy) {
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

  // 搜片结果已包含 detailUrl，应用层可直接导入播放源。
  function requestPlayback(entry, preserveHistory) {
    const detailUrl = String(entry?.detailUrl || "").trim();
    const title = String(entry?.title || "").trim();
    if (!detailUrl) {
      setStatus("这个结果暂时不能播放，换一个试试", "warn");
      return;
    }
    preserveHistory?.();
    close();
    root.dispatchEvent(new CustomEvent("play:request", { detail: { detailUrl, title } }));
  }

  async function loadChatSearchPage(message, currentSection, target) {
    const keyword = String(message?.searchKeyword || "").trim();
    if (!keyword || !target?.url) {
      return;
    }

    pageController?.abort();
    const controller = new AbortController();
    pageController = controller;
    updateComposerState();
    setChatPaginationBusy(currentSection, true);
    setStatus(`正在捞第 ${target.page} 页…`);
    let nextSection = null;
    try {
      const params = new URLSearchParams({
        wd: keyword,
        page: String(target.page),
        pageUrl: target.url,
      });
      const data = await apiRequest(`/api/search?${params.toString()}`, { signal: controller.signal });
      const items = (Array.isArray(data?.results) ? data.results : []).slice(0, MAX_HISTORY_RESULTS);
      if (items.length === 0) {
        throw new Error("这一页没有可用结果");
      }

      message.results = items;
      message.pagination = data.pagination || null;
      nextSection = createHistoryResults(message);
      currentSection.replaceWith(nextSection);
      setStatus(`已显示第 ${message.pagination?.currentPage || target.page} / ${message.pagination?.totalPages || target.page} 页`, "ok");
      scrollToLatest(messagesElement, "auto");
    } catch (error) {
      if (pageController === controller && error.name !== "AbortError") {
        setStatus(error.message || "换页失败", "warn");
      }
      if (pageController === controller) {
        setChatPaginationBusy(currentSection, false);
      }
    } finally {
      if (pageController === controller) {
        pageController = null;
        updateComposerState();
      }
    }

    return nextSection;
  }

  function createHistoryResults(message, preserveHistory) {
    let section = null;
    const onPage = async (target) => {
      preserveHistory?.();
      const nextSection = await loadChatSearchPage(message, section, target);
      if (nextSection) {
        section = nextSection;
      }
      return nextSection;
    };
    section = createResultsElement(
      root,
      message.results,
      (entry) => requestPlayback(entry, preserveHistory),
      message.pagination,
      onPage,
    );
    return section;
  }

  function updateComposerState() {
    const hasText = /\S/.test(input.value);
    const isPageBusy = Boolean(pageController);
    const composerDisabled = isBusy || isPageBusy;
    const sendDisabled = composerDisabled || !hasText;

    if (sendButton.disabled !== sendDisabled) {
      sendButton.disabled = sendDisabled;
    }
    if (sendButton.hidden !== isBusy) {
      sendButton.hidden = isBusy;
    }
    if (stopButton.hidden === isBusy) {
      stopButton.hidden = !isBusy;
    }
    if (input.disabled !== composerDisabled) {
      input.disabled = composerDisabled;
    }
    if (newButton.disabled !== composerDisabled) {
      newButton.disabled = composerDisabled;
    }
    if (closeButton.disabled) {
      closeButton.disabled = false;
    }
  }

  function resizeInputNow() {
    if (usesCompactComposer) {
      input.style.removeProperty("height");
      return;
    }
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
  }

  function scheduleInputUi() {
    if (inputUiFrame) {
      return;
    }

    const requestFrame = windowRef.requestAnimationFrame || ((callback) => windowRef.setTimeout(callback, 0));
    inputUiFrame = requestFrame(() => {
      inputUiFrame = 0;
      if (!isComposing && !usesCompactComposer) {
        resizeInputNow();
      }
      updateComposerState();
    });
  }

  function resizeInput() {
    if (isComposing) {
      return;
    }
    resizeInputNow();
  }

  function renderHistory() {
    const persona = PERSONAS[activePersona];
    const history = histories.get(activePersona) || [];
    const fragment = root.createDocumentFragment();

    if (history.length === 0) {
      const welcome = root.createElement("div");
      welcome.className = "mascot-chat-welcome";
      const mark = root.createElement("span");
      mark.className = "mascot-chat-welcome-mark";
      mark.textContent = "♪";
      const text = root.createElement("p");
      text.textContent = persona.greeting;
      welcome.append(mark, text);
      fragment.append(welcome);
    } else {
      history.forEach((message) => {
        const rendered = createMessageElement(root, message);
        rendered.item.querySelector(".mascot-chat-message-label").textContent =
          message.role === "user" ? "你" : persona.name;
        if (message.role === "assistant") {
          renderMarkdownInto(rendered.bubble, message.content);
        }
        if (Array.isArray(message.results) && message.results.length > 0) {
          rendered.item.append(createHistoryResults(message));
        }
        fragment.append(rendered.item);
      });
    }

    messagesElement.replaceChildren(fragment);
    windowRef.requestAnimationFrame?.(() => scrollToLatest(messagesElement, "auto"));
  }

  function applyPersona(personaKey) {
    const persona = PERSONAS[personaKey];
    if (!persona) {
      return false;
    }

    activePersona = personaKey;
    dialog.dataset.persona = personaKey;
    title.textContent = persona.title;
    avatar.src = persona.avatar;
    input.placeholder = persona.placeholder;
    setStatus("");
    renderHistory();
    return true;
  }

  function restoreFocus() {
    const target = [previousFocus, root.querySelector(`[data-mascot="${activePersona}"]`)]
      .find(canReceiveFocus);
    target?.focus({ preventScroll: true });
  }

  function open(personaKey) {
    if (!canOpen() || !applyPersona(personaKey)) {
      return false;
    }

    if (isOpen) {
      input.focus({ preventScroll: true });
      return true;
    }

    isOpen = true;
    previousFocus = root.activeElement;
    overlay.hidden = false;
    shell.inert = true;
    root.body?.classList.add("mascot-chat-open");
    root.dispatchEvent(new CustomEvent("mascot:chat-visibility", { detail: { open: true } }));
    windowRef.cancelAnimationFrame?.(revealFrame);
    revealFrame = windowRef.requestAnimationFrame?.(() => overlay.classList.add("is-open")) || 0;
    windowRef.clearTimeout(focusTimer);
    focusTimer = windowRef.setTimeout(() => input.focus({ preventScroll: true }), 40);
    return true;
  }

  function close() {
    if (!isOpen) {
      return;
    }

    isOpen = false;
    requestController?.abort();
    pageController?.abort();
    requestController = null;
    pageController = null;
    isBusy = false;
    updateComposerState();
    overlay.classList.remove("is-open");
    shell.inert = false;
    root.body?.classList.remove("mascot-chat-open");
    root.dispatchEvent(new CustomEvent("mascot:chat-visibility", { detail: { open: false } }));
    windowRef.clearTimeout(focusTimer);
    focusTimer = null;

    const reduceMotion = windowRef.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    windowRef.setTimeout(() => {
      if (!isOpen) {
        overlay.hidden = true;
        restoreFocus();
      }
    }, reduceMotion ? 0 : 180);
  }

  function clearConversation() {
    if (isBusy) {
      return;
    }
    const history = histories.get(activePersona) || [];
    if (history.length > 0 && !windowRef.confirm(`清空和${PERSONAS[activePersona].name}的当前对话？`)) {
      return;
    }
    histories.set(activePersona, []);
    renderHistory();
    setStatus("已开启新对话", "ok");
    input.focus({ preventScroll: true });
  }

  // 退出登录后清空全部角色的对话：口令由多设备共享，
  // 同一标签页换人使用时不应看到上一位的聊天记录。
  function reset() {
    close();
    Object.keys(PERSONAS).forEach((persona) => {
      histories.set(persona, []);
    });
    activePersona = "sulong";
    previousFocus = null;
    input.value = "";
    resizeInput();
    setStatus("");
    renderHistory();
    updateComposerState();
  }

  function appendUserMessage(content) {
    const history = trimHistoryToBudget(histories.get(activePersona) || []);
    history.push({ role: "user", content });
    const limitedHistory = trimHistoryImages(history.slice(-MAX_MESSAGES));
    histories.set(activePersona, limitedHistory);
    pruneRenderedHistoryImages(limitedHistory);

    if (messagesElement.querySelector(".mascot-chat-welcome")) {
      messagesElement.replaceChildren();
    }
    const rendered = createMessageElement(root, { role: "user", content });
    rendered.item.querySelector(".mascot-chat-message-label").textContent = "你";
    messagesElement.append(rendered.item);
    scrollToLatest(messagesElement);
  }

  async function sendMessage() {
    const content = input.value.trim();
    if (!content || isBusy) {
      return;
    }

    const requestPersona = activePersona;
    appendUserMessage(content);
    input.value = "";
    resizeInput();
    isBusy = true;
    updateComposerState();

    const assistantMessage = { role: "assistant", content: "" };
    const rendered = createMessageElement(root, assistantMessage, { streaming: true });
    rendered.item.querySelector(".mascot-chat-message-label").textContent = PERSONAS[requestPersona].name;
    rendered.bubble.textContent = "让我想想…";
    // createMessageElement 对空正文默认隐藏（纯图/纯卡片用）；
    // 流式等待期必须显式取消隐藏，否则占位与首个正文增量都不可见。
    // 纯媒体回答在流完成时会按 hasDeliveredPayload 路径重新隐藏。
    rendered.bubble.hidden = false;
    messagesElement.append(rendered.item);
    scrollToLatest(messagesElement);

    const controller = new AbortController();
    requestController = controller;
    let receivedDone = false;
    let streamError = null;
    let historyCommitted = false;
    let resultsSection = null;

    // 状态提示写在气泡里，首个正文增量到达前被替换；
    // 正文开始后再次出现的活动（如先写字再画图）也回到气泡内提示。
    function showBubbleStatus(text) {
      if (!assistantMessage.content) {
        rendered.bubble.textContent = text;
      }
    }

    // 中断/出错时保留已流出的部分回答：正文进历史，气泡保留内容并追加
    // 小字注记，避免用户已经看到的回复被错误文案整体覆盖。
    // 纯图/纯卡片回答（无正文）不算失败：隐藏气泡，只留媒体。
    function hasDeliveredPayload() {
      return Boolean(
        assistantMessage.content.trim()
        || (assistantMessage.images && assistantMessage.images.length > 0)
        || (assistantMessage.results && assistantMessage.results.length > 0),
      );
    }

    function commitAssistantMessage() {
      if (historyCommitted) {
        return;
      }
      const history = trimHistoryToBudget(histories.get(requestPersona) || []);
      history.push(assistantMessage);
      const limitedHistory = trimHistoryImages(history.slice(-MAX_MESSAGES));
      histories.set(requestPersona, limitedHistory);
      if (requestPersona === activePersona) {
        pruneRenderedHistoryImages(limitedHistory);
      }
      historyCommitted = true;
    }

    function keepPartialContent(noteClass, noteText) {
      commitAssistantMessage();
      if (assistantMessage.content.trim()) {
        renderMarkdownInto(rendered.bubble, assistantMessage.content);
        const note = root.createElement("p");
        note.className = noteClass;
        note.textContent = noteText;
        rendered.bubble.append(note);
      } else {
        rendered.bubble.hidden = true;
      }
    }

    try {
      const response = await apiRequest("/api/chat", {
        method: "POST",
        body: {
          persona: requestPersona,
          // 图片和搜片卡片只用于当前页面展示，不能随下一轮请求重复上传。
          messages: normalizeHistory(histories.get(requestPersona)),
        },
        signal: controller.signal,
        rawResponse: true,
      });

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      await consumeSse(response, {
        delta(data) {
          const delta = typeof data?.content === "string" ? data.content : "";
          if (!delta || requestController !== controller) {
            return;
          }
          const nextContent = assistantMessage.content + delta;
          if (nextContent.length > MAX_RESPONSE_CHARS) {
            throw new Error("AI 回应过长，已自动停止");
          }
          assistantMessage.content = nextContent;
          commitAssistantMessage();
          renderMarkdownInto(rendered.bubble, assistantMessage.content);
          scrollToLatest(messagesElement, "auto");
        },
        activity(data) {
          if (requestController !== controller) {
            return;
          }
          const action = String(data?.action || "").trim();
          const labels = {
            web_search: "正在联网查资料…",
            image_generation: "正在画图…",
            drama_search: "正在片库里搜…",
          };
          const query = String(data?.query || "").trim();
          if (action === "web_search" && query) {
            showBubbleStatus(`正在联网查「${query}」…`);
          } else if (labels[action]) {
            showBubbleStatus(labels[action]);
          }
        },
        image(data) {
          if (requestController !== controller || typeof data?.result !== "string" || !data.result) {
            return;
          }
          const src = `data:image/png;base64,${data.result}`;
          const currentImages = assistantMessage.images || [];
          const currentImageChars = currentImages.reduce((total, image) => total + image.length, 0);
          if (
            data.result.length > MAX_IMAGE_DATA_CHARS
            || currentImages.length >= MAX_HISTORY_IMAGES
            || currentImageChars + src.length > MAX_RESPONSE_IMAGE_CHARS
          ) {
            setStatus("图片过大或过多，已跳过", "warn");
            return;
          }
          const figure = root.createElement("figure");
          figure.className = "mascot-chat-image";
          const img = root.createElement("img");
          img.src = src;
          img.alt = `${PERSONAS[requestPersona].name} 生成的图片`;
          img.loading = "lazy";
          figure.append(img);
          rendered.item.append(figure);
          assistantMessage.images = [...currentImages, src];
          while (rendered.item.querySelectorAll(".mascot-chat-image").length > MAX_HISTORY_IMAGES) {
            rendered.item.querySelector(".mascot-chat-image")?.remove();
          }
          commitAssistantMessage();
          const limitedHistory = trimHistoryImages(histories.get(requestPersona) || []);
          histories.set(requestPersona, limitedHistory);
          if (requestPersona === activePersona) {
            pruneRenderedHistoryImages(limitedHistory);
          }
          scrollToLatest(messagesElement, "auto");
        },
        results(data) {
          const items = Array.isArray(data?.items) ? data.items : [];
          if (requestController !== controller || items.length === 0) {
            return;
          }
          assistantMessage.searchKeyword = String(data?.keyword || "").trim();
          assistantMessage.pagination = data?.pagination || null;
          assistantMessage.results = [...(assistantMessage.results || []), ...items]
            .filter((entry) => entry && typeof entry.title === "string" && entry.title.trim())
            .slice(-MAX_HISTORY_RESULTS);
          commitAssistantMessage();
          const nextSection = createHistoryResults(assistantMessage, commitAssistantMessage);
          if (resultsSection?.parentNode === rendered.item) {
            resultsSection.replaceWith(nextSection);
          } else {
            rendered.item.append(nextSection);
          }
          resultsSection = nextSection;
          scrollToLatest(messagesElement, "auto");
        },
        done() {
          receivedDone = true;
        },
        error(data) {
          streamError = new Error(String(data?.message || "AI 回应中断，请重试"));
        },
      });

      if (requestController !== controller) {
        return;
      }
      if (streamError) {
        throw streamError;
      }
      if (!receivedDone || !hasDeliveredPayload()) {
        throw new Error("AI 没有完成这次回答，请重试");
      }

      rendered.item.classList.remove("is-streaming");
      // 纯图/纯卡片回答：隐藏空正文气泡，避免残留"让我想想…"占位或空气泡。
      rendered.bubble.hidden = !assistantMessage.content.trim();
      commitAssistantMessage();
    } catch (error) {
      if (requestController !== controller) {
        return;
      }
      rendered.item.classList.remove("is-streaming");
      if (error.name === "AbortError") {
        if (assistantMessage.content.trim()) {
          keepPartialContent("mascot-chat-stopped-note", "（已停下）");
        } else {
          rendered.item.remove();
        }
        setStatus("已停止生成", "warn");
      } else if (assistantMessage.content.trim()) {
        // 流中途出错但已有正文：保留部分回答，追加错误注记，同样进历史。
        keepPartialContent("mascot-chat-stopped-note mascot-chat-error-note", "（连接中断，回答不完整）");
        setStatus("这次没接上，可以再发一次", "warn");
      } else {
        rendered.item.classList.add("is-error");
        rendered.bubble.textContent = error.message || "AI 对话暂时不可用";
        setStatus("这次没接上，可以再发一次", "warn");
      }
    } finally {
      if (requestController === controller) {
        requestController = null;
        isBusy = false;
        updateComposerState();
        if (isOpen) {
          input.focus({ preventScroll: true });
        }
      }
    }
  }

  function handleKeydown(event) {
    if (!isOpen) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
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

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void sendMessage();
  });
  input.addEventListener("input", () => {
    scheduleInputUi();
  });
  input.addEventListener("compositionstart", () => {
    isComposing = true;
  });
  input.addEventListener("compositionend", () => {
    isComposing = false;
    scheduleInputUi();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  });
  stopButton.addEventListener("click", () => requestController?.abort());
  closeButton.addEventListener("click", close);
  newButton.addEventListener("click", clearConversation);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) {
      close();
    }
  });
  root.addEventListener("keydown", handleKeydown);

  updateComposerState();
  return Object.freeze({ close, open, reset });
}
