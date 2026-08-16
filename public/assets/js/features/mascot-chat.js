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
const MAX_HISTORY_RESULTS = 6;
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
      ...(Array.isArray(message.images) && message.images.length > 0
        ? { images: message.images.filter((src) => typeof src === "string" && src).slice(0, MAX_HISTORY_IMAGES) }
        : {}),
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

// 搜索结果卡片列表：点击任一卡片即带着剧名跳到播放器搜索页。
function createResultsElement(root, items, onPick) {
  const list = root.createElement("div");
  list.className = "mascot-chat-results";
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
    if (entry.meta || entry.remark) {
      const meta = root.createElement("span");
      meta.className = "mascot-chat-result-meta";
      meta.textContent = [entry.meta, entry.remark].filter(Boolean).join(" · ");
      info.append(meta);
    }
    card.append(info);
    card.addEventListener("click", () => onPick(entry));
    list.append(card);
  });
  return list;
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
  let revealFrame = 0;
  let focusTimer = null;

  function setStatus(text, type = "") {
    status.textContent = text || "";
    status.dataset.type = type;
  }

  // 点击搜索结果卡片：关掉对话框，交给应用层跳到搜索页执行站内搜索
  // （app.js 监听 search:request，与 mascot:chat-request 同构）。
  function requestSearch(keyword) {
    const value = String(keyword || "").trim();
    if (!value) {
      return;
    }
    close();
    root.dispatchEvent(new CustomEvent("search:request", { detail: { keyword: value } }));
  }

  function updateComposerState() {
    const hasText = Boolean(input.value.trim());
    sendButton.disabled = isBusy || !hasText;
    sendButton.hidden = isBusy;
    stopButton.hidden = !isBusy;
    input.disabled = isBusy;
    newButton.disabled = isBusy;
    closeButton.disabled = false;
  }

  function resizeInput() {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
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
          rendered.item.append(createResultsElement(root, message.results, (entry) => {
            requestSearch(entry.title);
          }));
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
    requestController = null;
    isBusy = false;
    updateComposerState();
    overlay.classList.remove("is-open");
    shell.inert = false;
    root.body?.classList.remove("mascot-chat-open");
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
    histories.set(activePersona, history.slice(-MAX_MESSAGES));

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

    function keepPartialContent(noteClass, noteText) {
      const history = trimHistoryToBudget(histories.get(requestPersona) || []);
      const completed = { role: "assistant", content: assistantMessage.content };
      if (assistantMessage.images?.length) {
        completed.images = assistantMessage.images;
      }
      if (assistantMessage.results?.length) {
        completed.results = assistantMessage.results;
      }
      history.push(completed);
      histories.set(requestPersona, history.slice(-MAX_MESSAGES));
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
          messages: histories.get(requestPersona),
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
          assistantMessage.content += delta;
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
          const figure = root.createElement("figure");
          figure.className = "mascot-chat-image";
          const img = root.createElement("img");
          img.src = src;
          img.alt = `${PERSONAS[requestPersona].name} 生成的图片`;
          img.loading = "lazy";
          figure.append(img);
          rendered.item.append(figure);
          assistantMessage.images = [...(assistantMessage.images || []), src].slice(-MAX_HISTORY_IMAGES);
          scrollToLatest(messagesElement, "auto");
        },
        results(data) {
          const items = Array.isArray(data?.items) ? data.items : [];
          if (requestController !== controller || items.length === 0) {
            return;
          }
          rendered.item.append(createResultsElement(root, items, (entry) => {
            requestSearch(entry.title);
          }));
          assistantMessage.results = [...(assistantMessage.results || []), ...items]
            .filter((entry) => entry && typeof entry.title === "string" && entry.title.trim())
            .slice(-MAX_HISTORY_RESULTS);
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
      const history = trimHistoryToBudget(histories.get(requestPersona) || []);
      const completed = { role: "assistant", content: assistantMessage.content };
      if (assistantMessage.images?.length) {
        completed.images = assistantMessage.images;
      }
      if (assistantMessage.results?.length) {
        completed.results = assistantMessage.results;
      }
      history.push(completed);
      histories.set(requestPersona, history.slice(-MAX_MESSAGES));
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
    resizeInput();
    updateComposerState();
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
