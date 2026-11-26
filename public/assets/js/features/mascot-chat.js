const PERSONAS = Object.freeze({
  sulong: Object.freeze({
    name: "素龙",
    title: "和素龙聊聊",
    avatar: "/assets/img/decor/sulong-mascot-v3-sm.webp",
    greeting: "嘿，来都来了。今天想聊音乐、片子，还是你刚刚遇到的事？",
    placeholder: "跟素龙说点什么…",
  }),
  pangbao: Object.freeze({
    name: "胖宝",
    title: "和胖宝聊聊",
    avatar: "/assets/img/decor/pangbao-mascot-v4-sm.webp",
    greeting: "我在。想聊一首歌、一部片，或只是把今天的心情说出来，都可以。",
    placeholder: "跟胖宝说点什么…",
  }),
});

import { renderMarkdownInto } from "./mascot-markdown.js?v=mobile-p0-20261120";
import { consumeSse } from "../core/sse-stream.js?v=mobile-p0-20261120";
import { processImageFile } from "./mascot-image-processor.js?v=mobile-p0-20261120";
import { createSpeechController, toSpeechText } from "./mascot-speech.js?v=mobile-p0-20261120";
import {
  createResultsElement,
  setChatPaginationBusy,
} from "./mascot-search-results.js?v=mobile-p0-20261120";

const MAX_MESSAGES = 24;
// 为服务端 MAX_TOTAL_CHARS(16000) 留出一条 MAX_MESSAGE_CHARS(3000) 的余量，
// 保证裁剪后的历史加上最长的新消息仍在服务端预算内。
const MAX_HISTORY_CHARS = 13000;
const MAX_HISTORY_IMAGES = 4;
const MAX_HISTORY_IMAGE_CHARS = 6 * 1024 * 1024;
const MAX_USER_IMAGES = 4;
const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_RESPONSE_IMAGE_CHARS = 8 * 1024 * 1024;
const MAX_IMAGE_DATA_CHARS = 8 * 1024 * 1024;
const MAX_RESPONSE_CHARS = 3000;
// 搜索接口本身已按页返回；这里仅保留一个异常响应保护值，避免超大响应撑爆内存。
const MAX_HISTORY_RESULTS = 50;
// 单条助手消息保留的搜片分组数：模型循环调用工具时不至于堆出无限卡片区块。
const MAX_HISTORY_SEARCHES = 6;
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

// 导出供测试锁定请求体契约：图片必须随消息发送，服务端只读 message.images。
export function normalizeHistory(input) {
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
    .map((message) => {
      // 只有用户消息能带图：AI 生成的图片在助手历史里，重传既浪费预算，
      // 服务端也会以「只有用户消息可以携带图片」拒绝整个请求。
      const images = message.role === "user" && Array.isArray(message.images)
        ? message.images.filter((src) => typeof src === "string" && src).slice(0, MAX_HISTORY_IMAGES)
        : [];
      const content = message.content.trim();
      return images.length > 0 ? { role: message.role, content, images } : { role: message.role, content };
    });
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

  // 只有助手消息带朗读按钮；用户自己的话没有朗读价值。
  let speakButton = null;
  if (message.role === "assistant") {
    speakButton = root.createElement("button");
    speakButton.type = "button";
    speakButton.className = "mascot-chat-speak";
    speakButton.hidden = true;
    speakButton.setAttribute("aria-label", "朗读这条回复");
    speakButton.title = "朗读";
    // HTML 解析器会把属性名转小写（viewBox → viewbox），而 SVG 属性区分大小写。
    // 用 createElementNS 建元素、setAttributeNS 设属性，否则视口是 0×0，
    // 路径算出来的包围盒宽高都是 0，图标完全不显示。
    const icon = root.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    const path = root.createElementNS("http://www.w3.org/2000/svg", "path");
    // 喇叭 + 声波：与播放/停止的三角图标区分开，避免和播放器控制混淆。
    path.setAttribute("d", "M4 9v6h4l5 4V5L8 9H4zm12.5-1.5a5 5 0 0 1 0 9M19 5a9 9 0 0 1 0 14");
    icon.append(path);
    speakButton.append(icon);
    item.append(speakButton);
  }

  return { item, bubble, speakButton };
}

function scrollToLatest(container, behavior = "smooth") {
  container.scrollTo({ top: container.scrollHeight, behavior });
}

// 限流响应带 retry-after 头：把秒数拼进提示，用户才知道要等多久。
function readRetryAfterSeconds(response) {
  const seconds = Number(response.headers?.get?.("retry-after"));
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
}

async function readErrorMessage(response) {
  const data = await response.json().catch(() => ({}));
  const message = String(data.message || "AI 对话暂时不可用");
  const retryAfterSeconds = readRetryAfterSeconds(response);
  return retryAfterSeconds ? `${message}（约 ${retryAfterSeconds} 秒后可再试）` : message;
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
  const imageButton = findRequired(root, "#mascotChatImageButton");
  const imageInput = findRequired(root, "#mascotChatImageInput");
  const imagePreviews = findRequired(root, "#mascotChatImagePreviews");
  const shell = findRequired(root, ".shell");
  const windowRef = root.defaultView || globalThis;
  // 历史只存内存：对话框开关、切换角色都保留（含图片），
  // 刷新或关闭标签页即清空；不做跨会话持久化。
  const histories = new Map(Object.keys(PERSONAS).map((persona) => [persona, []]));
  const pendingImages = new Map();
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
  let speakingButton = null;
  const usesCompactComposer = Boolean(windowRef.matchMedia?.("(max-width: 640px)").matches);
  // 朗读只在本机浏览器里进行，不经过服务端，也不会写进对话历史。
  const speech = createSpeechController({
    windowRef,
    onStateChange: () => syncSpeakButtons(),
  });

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

  // group 形如 { keyword, results, pagination }：一轮内每次 drama_search 各自
  // 独立成组，翻页只替换本组，互不影响。
  async function loadChatSearchPage(group, currentSection, target) {
    const keyword = String(group?.keyword || "").trim();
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

      group.results = items;
      group.pagination = data.pagination || null;
      nextSection = createHistoryResults(group);
      currentSection.replaceWith(nextSection);
      setStatus(`已显示第 ${group.pagination?.currentPage || target.page} / ${group.pagination?.totalPages || target.page} 页`, "ok");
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

  function createHistoryResults(group, preserveHistory) {
    let section = null;
    const onPage = async (target) => {
      preserveHistory?.();
      const nextSection = await loadChatSearchPage(group, section, target);
      if (nextSection) {
        section = nextSection;
      }
      return nextSection;
    };
    section = createResultsElement(
      root,
      group.results,
      (entry) => requestPlayback(entry, preserveHistory),
      group.pagination,
      onPage,
    );
    return section;
  }

  // 历史消息里的全部搜片分组，按到达顺序各渲染一个卡片区块。
  function appendSearchGroups(item, message, preserveHistory) {
    const sections = new Map();
    (message.searches || []).forEach((group) => {
      if (!Array.isArray(group?.results) || group.results.length === 0) {
        return;
      }
      const section = createHistoryResults(group, preserveHistory);
      sections.set(group, section);
      item.append(section);
    });
    return sections;
  }

  function updateComposerState() {
    const hasText = /\S/.test(input.value);
    const hasImages = pendingImages.size > 0;
    const isPageBusy = Boolean(pageController);
    const composerDisabled = isBusy || isPageBusy;
    const sendDisabled = composerDisabled || (!hasText && !hasImages);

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
    if (imageButton.disabled !== composerDisabled) {
      imageButton.disabled = composerDisabled;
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

  // 预览条在模板里默认 hidden；有待发图片时才显示，清空后重新隐藏，
  // 避免空容器撑出一段多余的间距。
  function syncImagePreviewVisibility() {
    imagePreviews.hidden = pendingImages.size === 0;
  }

  function clearPendingImages() {
    pendingImages.clear();
    imagePreviews.replaceChildren();
    syncImagePreviewVisibility();
  }

  function removePendingImage(id) {
    pendingImages.delete(id);
    const preview = imagePreviews.querySelector(`[data-image-id="${id}"]`);
    preview?.remove();
    syncImagePreviewVisibility();
    scheduleInputUi();
  }

  function addPendingImage(id, dataUrl) {
    if (pendingImages.has(id)) {
      return;
    }
    pendingImages.set(id, dataUrl);

    const preview = root.createElement("div");
    preview.className = "mascot-chat-image-preview";
    preview.dataset.imageId = id;

    const img = root.createElement("img");
    img.src = dataUrl;
    img.alt = "待发送的图片";

    const removeBtn = root.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "mascot-chat-image-remove";
    removeBtn.textContent = "×";
    removeBtn.setAttribute("aria-label", "移除图片");
    removeBtn.addEventListener("click", () => removePendingImage(id));

    preview.append(img, removeBtn);
    imagePreviews.append(preview);
    syncImagePreviewVisibility();
    scheduleInputUi();
  }

  async function handleImageSelect(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";

    if (files.length === 0) {
      return;
    }

    const remaining = MAX_USER_IMAGES - pendingImages.size;
    if (remaining <= 0) {
      setStatus(`最多同时上传 ${MAX_USER_IMAGES} 张图片`, "warn");
      return;
    }

    const toProcess = files.slice(0, remaining);
    for (const file of toProcess) {
      try {
        const result = await processImageFile(file, {
          maxSizeBytes: MAX_IMAGE_SIZE_BYTES,
          maxDataUrlChars: MAX_IMAGE_DATA_CHARS,
        });
        addPendingImage(result.id, result.dataUrl);
      } catch (error) {
        setStatus(error.message || "图片处理失败", "warn");
      }
    }

    if (files.length > toProcess.length) {
      setStatus(`最多同时上传 ${MAX_USER_IMAGES} 张，已忽略多余的`, "warn");
    }
  }

  async function handleImagePaste(event) {
    const items = Array.from(event.clipboardData?.items || []);
    const imageItems = items.filter((item) => item.type.startsWith("image/"));

    if (imageItems.length === 0) {
      return;
    }

    event.preventDefault();

    const remaining = MAX_USER_IMAGES - pendingImages.size;
    if (remaining <= 0) {
      setStatus(`最多同时上传 ${MAX_USER_IMAGES} 张图片`, "warn");
      return;
    }

    const toProcess = imageItems.slice(0, remaining);
    for (const item of toProcess) {
      const file = item.getAsFile();
      if (!file) {
        continue;
      }
      try {
        const result = await processImageFile(file, {
          maxSizeBytes: MAX_IMAGE_SIZE_BYTES,
          maxDataUrlChars: MAX_IMAGE_DATA_CHARS,
        });
        addPendingImage(result.id, result.dataUrl);
      } catch (error) {
        setStatus(error.message || "图片处理失败", "warn");
      }
    }

    if (imageItems.length > toProcess.length) {
      setStatus(`最多同时上传 ${MAX_USER_IMAGES} 张，已忽略多余的`, "warn");
    }
  }

  async function handleImageDrop(event) {
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files || []).filter((file) =>
      file.type.startsWith("image/"),
    );

    if (files.length === 0) {
      return;
    }

    const remaining = MAX_USER_IMAGES - pendingImages.size;
    if (remaining <= 0) {
      setStatus(`最多同时上传 ${MAX_USER_IMAGES} 张图片`, "warn");
      return;
    }

    const toProcess = files.slice(0, remaining);
    for (const file of toProcess) {
      try {
        const result = await processImageFile(file, {
          maxSizeBytes: MAX_IMAGE_SIZE_BYTES,
          maxDataUrlChars: MAX_IMAGE_DATA_CHARS,
        });
        addPendingImage(result.id, result.dataUrl);
      } catch (error) {
        setStatus(error.message || "图片处理失败", "warn");
      }
    }

    if (files.length > toProcess.length) {
      setStatus(`最多同时上传 ${MAX_USER_IMAGES} 张，已忽略多余的`, "warn");
    }
  }


  // 朗读按钮的显隐与状态集中在这里：只有拿到可朗读正文后才出现，
  // 正在朗读的那条显示「停止」，其余显示「朗读」。
  function syncSpeakButtons() {
    messagesElement.querySelectorAll(".mascot-chat-speak").forEach((button) => {
      const text = button.dataset.speechText || "";
      const isActive = speakingButton === button && speech.isSpeaking();
      button.hidden = !text;
      button.classList.toggle("is-speaking", isActive);
      button.setAttribute("aria-label", isActive ? "停止朗读" : "朗读这条回复");
      button.title = isActive ? "停止朗读" : "朗读";
    });
  }

  function stopSpeaking() {
    speakingButton = null;
    speech.stop();
    syncSpeakButtons();
  }

  function wireSpeakButton(button, readContent) {
    if (!button || !speech.isSupported()) {
      return;
    }
    button.addEventListener("click", () => {
      // 点击时再取正文：流式消息的 content 在生成过程中持续变化，
      // 渲染时就抓快照会读到半句话。
      const text = readContent();
      if (speakingButton === button && speech.isSpeaking()) {
        stopSpeaking();
        return;
      }
      speakingButton = button;
      if (!speech.speak(text)) {
        speakingButton = null;
      }
      syncSpeakButtons();
    });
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
          if (rendered.speakButton) {
            const speechText = toSpeechText(message.content);
            rendered.speakButton.dataset.speechText = speechText;
            wireSpeakButton(rendered.speakButton, () => message.content);
          }
        }
        appendSearchGroups(rendered.item, message);
        fragment.append(rendered.item);
      });
    }

    messagesElement.replaceChildren(fragment);
    syncSpeakButtons();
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
    // 关掉对话框却继续朗读会让用户找不到停止入口。
    stopSpeaking();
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
    // 被朗读的那条消息即将从 DOM 移除，朗读必须跟着停，否则按钮没了但声音还在。
    stopSpeaking();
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
    clearPendingImages();
    resizeInput();
    setStatus("");
    renderHistory();
    updateComposerState();
  }

  function appendUserMessage(content, images = []) {
    const history = histories.get(activePersona) || [];
    const message = { role: "user", content };
    if (images.length > 0) {
      message.images = images;
    }
    history.push(message);
    // 新消息必须参与预算计算：先 push 再裁剪，否则裁剪后的历史加上新消息
    // 会超出服务端 MAX_TOTAL_CHARS，长对话里发一条长消息就被 400 拒绝。
    const limitedHistory = trimHistoryImages(trimHistoryToBudget(history).slice(-MAX_MESSAGES));
    histories.set(activePersona, limitedHistory);
    pruneRenderedHistoryImages(limitedHistory);

    if (messagesElement.querySelector(".mascot-chat-welcome")) {
      messagesElement.replaceChildren();
    }
    const rendered = createMessageElement(root, message);
    rendered.item.querySelector(".mascot-chat-message-label").textContent = "你";
    messagesElement.append(rendered.item);
    scrollToLatest(messagesElement);
  }

  async function sendMessage() {
    const content = input.value.trim();
    const images = Array.from(pendingImages.values());

    if ((!content && images.length === 0) || isBusy) {
      return;
    }

    const requestPersona = activePersona;
    // 纯图消息内容用占位符，避免持久化空字符串被校验拒绝。
    const messageContent = content || "[图片]";
    appendUserMessage(messageContent, images);
    input.value = "";
    clearPendingImages();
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

    // 每个 delta 都全量重解析 Markdown 并重建 DOM，长回答会累积上百次；
    // 按帧合并，一帧内多个增量只渲染一次。所有终态路径必须先 flush。
    let bubbleRenderFrame = 0;
    function flushBubbleRender() {
      if (bubbleRenderFrame) {
        windowRef.cancelAnimationFrame?.(bubbleRenderFrame);
        bubbleRenderFrame = 0;
      }
      if (requestController !== controller) {
        return;
      }
      renderMarkdownInto(rendered.bubble, assistantMessage.content);
      syncStreamingSpeakButton();
      scrollToLatest(messagesElement, "auto");
    }

    // 朗读按钮随正文增量出现，这样用户不必等整段生成完就能先听。
    // 点击时读取的是 assistantMessage.content 的实时值，不会读到半句快照。
    function syncStreamingSpeakButton() {
      if (!rendered.speakButton || !speech.isSupported()) {
        return;
      }
      const text = toSpeechText(assistantMessage.content);
      rendered.speakButton.dataset.speechText = text;
      if (!rendered.speakButton.dataset.speechWired && text) {
        rendered.speakButton.dataset.speechWired = "1";
        wireSpeakButton(rendered.speakButton, () => assistantMessage.content);
      }
      syncSpeakButtons();
    }
    function scheduleBubbleRender() {
      if (bubbleRenderFrame || !windowRef.requestAnimationFrame) {
        if (!windowRef.requestAnimationFrame) {
          flushBubbleRender();
        }
        return;
      }
      bubbleRenderFrame = windowRef.requestAnimationFrame(() => {
        bubbleRenderFrame = 0;
        flushBubbleRender();
      });
    }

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
        || (assistantMessage.searches && assistantMessage.searches.length > 0),
      );
    }

    function commitAssistantMessage() {
      if (historyCommitted) {
        return;
      }
      const history = histories.get(requestPersona) || [];
      history.push(assistantMessage);
      const limitedHistory = trimHistoryImages(trimHistoryToBudget(history).slice(-MAX_MESSAGES));
      histories.set(requestPersona, limitedHistory);
      if (requestPersona === activePersona) {
        pruneRenderedHistoryImages(limitedHistory);
      }
      historyCommitted = true;
    }

    function keepPartialContent(noteClass, noteText) {
      commitAssistantMessage();
      // 取消挂起的帧：否则它会在注记追加后重渲染，把注记抹掉。
      if (bubbleRenderFrame) {
        windowRef.cancelAnimationFrame?.(bubbleRenderFrame);
        bubbleRenderFrame = 0;
      }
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
          // 图片挂在各自消息上随历史发送：服务端只读 message.images，
          // 顶层 images 字段会被忽略。助手侧的 AI 生成图不重传。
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
          scheduleBubbleRender();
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
          // 每次 drama_search 独立成组：keyword/results/pagination 同源，
          // 一轮内搜多个关键词时各组分别显示、分别翻页，互不覆盖。
          const group = {
            keyword: String(data?.keyword || "").trim(),
            pagination: data?.pagination || null,
            results: items
              .filter((entry) => entry && typeof entry.title === "string" && entry.title.trim())
              .slice(-MAX_HISTORY_RESULTS),
          };
          if (group.results.length === 0) {
            return;
          }
          assistantMessage.searches = [...(assistantMessage.searches || []), group]
            .slice(-MAX_HISTORY_SEARCHES);
          commitAssistantMessage();
          rendered.item.append(createHistoryResults(group, commitAssistantMessage));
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
      // 收尾前刷出最后一帧，否则末尾增量停留在未渲染状态。
      flushBubbleRender();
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
      // 兜底取消挂起帧：错误分支直接写 textContent，残留的帧会把它覆盖掉。
      if (bubbleRenderFrame) {
        windowRef.cancelAnimationFrame?.(bubbleRenderFrame);
        bubbleRenderFrame = 0;
      }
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
  input.addEventListener("paste", (event) => {
    void handleImagePaste(event);
  });
  dialog.addEventListener("dragover", (event) => {
    event.preventDefault();
  });
  dialog.addEventListener("drop", (event) => {
    void handleImageDrop(event);
  });
  imageButton.addEventListener("click", () => {
    imageInput.click();
  });
  imageInput.addEventListener("change", (event) => {
    void handleImageSelect(event);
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
