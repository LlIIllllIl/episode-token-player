import { consumeSse } from "@legacy/core/sse-stream.js";
import { normalizeHistory } from "@legacy/features/mascot-chat.js";
import { processImageFile } from "@legacy/features/mascot-image-processor.js";
import { normalizeChatPagination } from "@legacy/features/mascot-search-results.js";
import { createSpeechController, toSpeechText } from "@legacy/features/mascot-speech.js";
import { signal } from "@preact/signals";
import type { ChatMessage, ChatSearchGroup, MascotId, SearchResultItem, StatusTone } from "../types";
import { apiRequest, token } from "./api";
import { confirmAction } from "./toast";
import { readChatHistories } from "./chatPersistence";

export type ChatMode = "single" | "dual_theater";
export type ChatHistoryKey = MascotId | "dual";

export interface ChatWatchContext {
  dramaName: string;
  episodeTitle: string;
  progressText: string;
}

export const DUAL_PERSONA = Object.freeze({
  name: "双宝",
  title: "双宝同屏陪你看",
  avatar: "/assets/img/decor/sulong-mascot-v3-sm.webp",
  greeting: "素龙和胖宝都在，边看边聊，想吐槽还是想被安慰都可以。",
  placeholder: "和双宝说点什么…",
});

export const PERSONAS = Object.freeze({
  sulong: {
    name: "素龙",
    title: "和素龙聊聊",
    avatar: "/assets/img/decor/sulong-mascot-v3-sm.webp",
    greeting: "嘿，来都来了。今天想聊音乐、片子，还是你刚刚遇到的事？",
    placeholder: "跟素龙说点什么…",
  },
  pangbao: {
    name: "胖宝",
    title: "和胖宝聊聊",
    avatar: "/assets/img/decor/pangbao-mascot-v4-sm.webp",
    greeting: "我在。想聊一首歌、一部片，或只是把今天的心情说出来，都可以。",
    placeholder: "跟胖宝说点什么…",
  },
});

const MAX_MESSAGES = 24;
const MAX_HISTORY_CHARS = 13000;
const MAX_HISTORY_IMAGES = 4;
const MAX_HISTORY_IMAGE_CHARS = 6 * 1024 * 1024;
export const MAX_USER_IMAGES = 4;
const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_RESPONSE_IMAGE_CHARS = 8 * 1024 * 1024;
const MAX_IMAGE_DATA_CHARS = 8 * 1024 * 1024;
const MAX_RESPONSE_CHARS = 3000;
const MAX_HISTORY_RESULTS = 50;
const MAX_HISTORY_SEARCHES = 6;

let messageSeq = 0;
function nextMessageId(): string {
  return `msg-${Date.now()}-${++messageSeq}`;
}

export const chatOpen = signal<boolean>(false);
export const activePersona = signal<MascotId>("sulong");
export const activeChatMode = signal<ChatMode>("single");
export const chatWatchContext = signal<ChatWatchContext | null>(null);
export const chatHistories = signal<Record<ChatHistoryKey, ChatMessage[]>>(readChatHistories());
export const chatBusy = signal<boolean>(false);
export const chatPageBusy = signal<boolean>(false);
export const chatStatus = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const pendingImages = signal<Array<{ id: string; dataUrl: string }>>([]);
export const speakingMessageId = signal<string>("");
export const speechSupported = signal<boolean>(false);

let requestController: AbortController | null = null;
let pageController: AbortController | null = null;

const speech = createSpeechController({
  windowRef: typeof window !== "undefined" ? window : undefined,
  onStateChange(speaking) {
    if (!speaking) {
      speakingMessageId.value = "";
    }
  },
});
speechSupported.value = speech.isSupported();

function trimHistoryToBudget(history: ChatMessage[]): ChatMessage[] {
  const copy = [...history];
  let totalCharacters = copy.reduce((sum, message) => sum + message.content.length, 0);
  while (copy.length > 0 && totalCharacters > MAX_HISTORY_CHARS) {
    const removed = copy.shift();
    totalCharacters -= removed?.content.length || 0;
  }
  return copy;
}

function trimHistoryImages(history: ChatMessage[]): ChatMessage[] {
  let remaining = MAX_HISTORY_IMAGE_CHARS;
  const result = history.map((msg) => ({ ...msg }));

  for (let messageIndex = result.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = result[messageIndex];
    if (!Array.isArray(message.images)) {
      continue;
    }
    const candidates = message.images.slice(-MAX_HISTORY_IMAGES);
    const kept: string[] = [];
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

  return result;
}

function currentHistoryKey(): ChatHistoryKey {
  return activeChatMode.value === "dual_theater" ? "dual" : activePersona.value;
}

function updatePersonaHistory(persona: ChatHistoryKey, updater: (prev: ChatMessage[]) => ChatMessage[]): void {
  const next = trimHistoryImages(trimHistoryToBudget(updater(chatHistories.value[persona] || [])).slice(-MAX_MESSAGES));
  chatHistories.value = {
    ...chatHistories.value,
    [persona]: next,
  };
}

function replaceMessageInHistory(persona: ChatHistoryKey, messageId: string, updater: (msg: ChatMessage) => ChatMessage): void {
  chatHistories.value = {
    ...chatHistories.value,
    [persona]: (chatHistories.value[persona] || []).map((msg) => (
      msg.id === messageId ? updater(msg) : msg
    )),
  };
}

export function stopSpeaking(): void {
  speakingMessageId.value = "";
  speech.stop();
}

export function toggleSpeakMessage(message: ChatMessage): void {
  speakBySegment(message.id, message.content);
}

export function toggleSpeakSegment(segmentId: string, text: string): void {
  speakBySegment(segmentId, text);
}

function speakBySegment(segmentId: string, content: string): void {
  if (!speech.isSupported()) {
    return;
  }
  if (speakingMessageId.value === segmentId && speech.isSpeaking()) {
    stopSpeaking();
    return;
  }
  if (!toSpeechText(content)) {
    return;
  }
  speakingMessageId.value = segmentId;
  if (!speech.speak(content)) {
    speakingMessageId.value = "";
  }
}

function normalizeWatchContextInput(input?: Partial<ChatWatchContext> | null): ChatWatchContext | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const clean = (value: unknown, max: number) => (
    typeof value === "string" ? value.replace(/[\r\n#`]+/g, " ").trim().slice(0, max) : ""
  );
  const dramaName = clean(input.dramaName, 60);
  const episodeTitle = clean(input.episodeTitle, 40);
  const progressText = clean(input.progressText, 20);
  if (!dramaName && !episodeTitle && !progressText) {
    return null;
  }
  return { dramaName, episodeTitle, progressText };
}

export function openChat(
  persona: MascotId,
  canOpen: boolean,
  watchContext?: Partial<ChatWatchContext> | null,
  initialMode: ChatMode = "single",
): void {
  if (!canOpen || !PERSONAS[persona]) {
    return;
  }
  stopSpeaking();
  activeChatMode.value = initialMode === "dual_theater" ? "dual_theater" : "single";
  if (activePersona.value !== persona) {
    activePersona.value = persona;
  }
  chatStatus.value = { text: "", tone: "" };
  chatWatchContext.value = normalizeWatchContextInput(watchContext);
  chatOpen.value = true;
  document.body.classList.add("mascot-chat-open");
  document.dispatchEvent(new CustomEvent("mascot:chat-visibility", { detail: { open: true } }));
}

export function switchChatPersona(next: MascotId): void {
  if (!chatOpen.value || chatBusy.value || !PERSONAS[next]) {
    return;
  }
  if (activeChatMode.value === "single" && activePersona.value === next) {
    return;
  }
  stopSpeaking();
  activeChatMode.value = "single";
  activePersona.value = next;
  chatStatus.value = { text: "", tone: "" };
}

export function switchChatMode(mode: ChatMode): void {
  if (!chatOpen.value || chatBusy.value || activeChatMode.value === mode) {
    return;
  }
  if (mode !== "single" && mode !== "dual_theater") {
    return;
  }
  stopSpeaking();
  activeChatMode.value = mode;
  chatStatus.value = { text: "", tone: "" };
}

export function dismissChatWatchContext(): void {
  chatWatchContext.value = null;
}

export function closeChat(): void {
  if (!chatOpen.value) {
    return;
  }
  chatOpen.value = false;
  chatWatchContext.value = null;
  requestController?.abort();
  pageController?.abort();
  requestController = null;
  pageController = null;
  chatBusy.value = false;
  chatPageBusy.value = false;
  stopSpeaking();
  document.body.classList.remove("mascot-chat-open");
  document.dispatchEvent(new CustomEvent("mascot:chat-visibility", { detail: { open: false } }));
}

export async function clearChatConversation(): Promise<void> {
  if (chatBusy.value || chatPageBusy.value) {
    return;
  }
  const key = currentHistoryKey();
  const current = chatHistories.value[key] || [];
  if (current.length > 0) {
    const name = key === "dual" ? "双宝" : PERSONAS[key].name;
    const confirmed = await confirmAction({
      title: "开启新对话",
      message: `清空和${name}的当前对话？`,
      confirmLabel: "清空",
      danger: true,
    });
    if (!confirmed) {
      return;
    }
  }
  stopSpeaking();
  chatHistories.value = { ...chatHistories.value, [key]: [] };
  chatStatus.value = { text: "已开启新对话", tone: "ok" };
}

export function removePendingImage(id: string): void {
  pendingImages.value = pendingImages.value.filter((item) => item.id !== id);
}

export async function addPendingImageFiles(files: File[]): Promise<void> {
  if (!files.length) {
    return;
  }
  const remaining = MAX_USER_IMAGES - pendingImages.value.length;
  if (remaining <= 0) {
    chatStatus.value = { text: `最多同时上传 ${MAX_USER_IMAGES} 张图片`, tone: "warn" };
    return;
  }
  const toProcess = files.slice(0, remaining);
  for (const file of toProcess) {
    try {
      const processed = await processImageFile(file, {
        maxSizeBytes: MAX_IMAGE_SIZE_BYTES,
        maxDataUrlChars: MAX_IMAGE_DATA_CHARS,
      });
      pendingImages.value = [...pendingImages.value, processed];
    } catch (error) {
      chatStatus.value = {
        text: error instanceof Error ? error.message : "图片处理失败",
        tone: "warn",
      };
    }
  }
  if (files.length > toProcess.length) {
    chatStatus.value = { text: `最多同时上传 ${MAX_USER_IMAGES} 张，已忽略多余的`, tone: "warn" };
  }
}

export function stopChatGeneration(): void {
  requestController?.abort();
}

async function readErrorMessage(response: Response): Promise<string> {
  const data = await response.json().catch(() => ({})) as { message?: string };
  const message = String(data.message || "AI 对话暂时不可用");
  const seconds = Number(response.headers?.get?.("retry-after"));
  return Number.isSafeInteger(seconds) && seconds > 0
    ? `${message}（约 ${seconds} 秒后可再试）`
    : message;
}

export async function sendChatMessage(rawText: string): Promise<void> {
  const content = rawText.trim();
  const images = pendingImages.value.map((item) => item.dataUrl);
  if ((!content && images.length === 0) || chatBusy.value || !token.value) {
    return;
  }

  const requestPersona = activePersona.value;
  const requestMode = activeChatMode.value;
  const requestHistoryKey: ChatHistoryKey = requestMode === "dual_theater" ? "dual" : requestPersona;
  const userMsg: ChatMessage = {
    id: nextMessageId(),
    role: "user",
    content: content || "[图片]",
    ...(images.length > 0 ? { images } : {}),
  };

  updatePersonaHistory(requestHistoryKey, (prev) => [...prev, userMsg]);
  pendingImages.value = [];
  chatBusy.value = true;
  chatStatus.value = { text: "", tone: "" };

  const assistantId = nextMessageId();
  const streamingMsg: ChatMessage = {
    id: assistantId,
    role: "assistant",
    content: "",
    streaming: true,
    noteText: "让我想想…",
  };
  chatHistories.value = {
    ...chatHistories.value,
    [requestHistoryKey]: [...(chatHistories.value[requestHistoryKey] || []), streamingMsg],
  };

  const controller = new AbortController();
  requestController = controller;
  let receivedDone = false;
  let streamError: Error | null = null;
  let accumulatedContent = "";
  let accumulatedImages: string[] = [];
  let accumulatedSearches: ChatSearchGroup[] = [];

  try {
    const historyForRequest = (chatHistories.value[requestHistoryKey] || []).filter((m) => m.id !== assistantId);
    const watchContext = chatWatchContext.value;
    const body: Record<string, unknown> = {
      // 双宝同屏也沿用合法单角色 persona；模式通过 mode 字段表达。
      persona: requestMode === "dual_theater" ? "sulong" : requestPersona,
      messages: normalizeHistory(historyForRequest),
    };
    if (requestMode === "dual_theater") {
      body.mode = "dual_theater";
    }
    if (watchContext) {
      // 单聊与双宝同屏都允许带上当前剧集上下文，用户点 × 后 signal 为 null。
      body.watchContext = watchContext;
    }
    const response = await apiRequest<Response>("/api/chat", {
      method: "POST",
      body,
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
        const nextContent = accumulatedContent + delta;
        if (nextContent.length > MAX_RESPONSE_CHARS) {
          throw new Error("AI 回应过长，已自动停止");
        }
        accumulatedContent = nextContent;
        replaceMessageInHistory(requestHistoryKey, assistantId, (msg) => ({
          ...msg,
          content: accumulatedContent,
          noteText: undefined,
        }));
      },
      activity(data) {
        if (requestController !== controller || accumulatedContent) {
          return;
        }
        const action = String(data?.action || "").trim();
        const labels: Record<string, string> = {
          web_search: "正在联网查资料…",
          image_generation: "正在画图…",
          drama_search: "正在片库里搜…",
        };
        const query = String(data?.query || "").trim();
        const statusLabel = action === "web_search" && query
          ? `正在联网查「${query}」…`
          : labels[action] || "";
        if (statusLabel) {
          replaceMessageInHistory(requestHistoryKey, assistantId, (msg) => ({
            ...msg,
            noteText: statusLabel,
          }));
        }
      },
      image(data) {
        if (requestController !== controller || typeof data?.result !== "string" || !data.result) {
          return;
        }
        const src = `data:image/png;base64,${data.result}`;
        const currentChars = accumulatedImages.reduce((sum, img) => sum + img.length, 0);
        if (
          data.result.length > MAX_IMAGE_DATA_CHARS
          || accumulatedImages.length >= MAX_HISTORY_IMAGES
          || currentChars + src.length > MAX_RESPONSE_IMAGE_CHARS
        ) {
          chatStatus.value = { text: "图片过大或过多，已跳过", tone: "warn" };
          return;
        }
        accumulatedImages = [...accumulatedImages, src];
        replaceMessageInHistory(requestHistoryKey, assistantId, (msg) => ({
          ...msg,
          images: accumulatedImages,
        }));
      },
      results(data) {
        const items = Array.isArray(data?.items) ? (data.items as SearchResultItem[]) : [];
        if (requestController !== controller || items.length === 0) {
          return;
        }
        const validItems = items
          .filter((entry) => entry && typeof entry.title === "string" && entry.title.trim())
          .slice(-MAX_HISTORY_RESULTS);
        if (validItems.length === 0) {
          return;
        }
        const group: ChatSearchGroup = {
          keyword: String(data?.keyword || "").trim(),
          pagination: normalizeChatPagination(data?.pagination) || null,
          results: validItems,
        };
        accumulatedSearches = [...accumulatedSearches, group].slice(-MAX_HISTORY_SEARCHES);
        replaceMessageInHistory(requestHistoryKey, assistantId, (msg) => ({
          ...msg,
          searches: accumulatedSearches,
        }));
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
    const hasPayload = Boolean(
      accumulatedContent.trim()
      || accumulatedImages.length > 0
      || accumulatedSearches.length > 0,
    );
    if (!receivedDone || !hasPayload) {
      throw new Error("AI 没有完成这次回答，请重试");
    }

    replaceMessageInHistory(requestHistoryKey, assistantId, (msg) => ({
      ...msg,
      streaming: false,
      noteText: undefined,
    }));
  } catch (error) {
    if (requestController !== controller) {
      return;
    }
    if (error instanceof Error && error.name === "AbortError") {
      if (accumulatedContent.trim()) {
        replaceMessageInHistory(requestHistoryKey, assistantId, (msg) => ({
          ...msg,
          streaming: false,
          noteClass: "mascot-chat-stopped-note",
          noteText: "（已停下）",
        }));
      } else {
        chatHistories.value = {
          ...chatHistories.value,
          [requestHistoryKey]: (chatHistories.value[requestHistoryKey] || []).filter((m) => m.id !== assistantId),
        };
      }
      chatStatus.value = { text: "已停止生成", tone: "warn" };
    } else if (accumulatedContent.trim()) {
      replaceMessageInHistory(requestHistoryKey, assistantId, (msg) => ({
        ...msg,
        streaming: false,
        noteClass: "mascot-chat-stopped-note mascot-chat-error-note",
        noteText: "（连接中断，回答不完整）",
      }));
      chatStatus.value = { text: "这次没接上，可以再发一次", tone: "warn" };
    } else {
      const msg = error instanceof Error ? error.message : "AI 对话暂时不可用";
      replaceMessageInHistory(requestHistoryKey, assistantId, (prev) => ({
        ...prev,
        streaming: false,
        error: true,
        content: msg,
        noteText: undefined,
      }));
      chatStatus.value = { text: "这次没接上，可以再发一次", tone: "warn" };
    }
  } finally {
    if (requestController === controller) {
      requestController = null;
      chatBusy.value = false;
    }
  }
}

export async function loadChatSearchPage(
  messageId: string,
  groupIndex: number,
  target: { page: number; url: string },
): Promise<void> {
  const historyKey = currentHistoryKey();
  const msg = (chatHistories.value[historyKey] || []).find((m) => m.id === messageId);
  const group = msg?.searches?.[groupIndex];
  const keyword = String(group?.keyword || "").trim();
  if (!keyword || !target?.url) {
    return;
  }

  pageController?.abort();
  const controller = new AbortController();
  pageController = controller;
  chatPageBusy.value = true;
  chatStatus.value = { text: `正在加载第 ${target.page} 页…`, tone: "" };

  try {
    const params = new URLSearchParams({
      wd: keyword,
      page: String(target.page),
      pageUrl: target.url,
    });
    const data = await apiRequest<{ results?: SearchResultItem[]; pagination?: unknown }>(
      `/api/search?${params.toString()}`,
      { signal: controller.signal },
    );
    if (pageController !== controller) return;
    const items = (Array.isArray(data?.results) ? data.results : []).slice(0, MAX_HISTORY_RESULTS);
    if (items.length === 0) {
      throw new Error("这一页没有可用结果");
    }
    const nextPagination = normalizeChatPagination(data.pagination);
    replaceMessageInHistory(historyKey, messageId, (current) => ({
      ...current,
      searches: (current.searches || []).map((g, idx) => (
        idx === groupIndex ? { ...g, results: items, pagination: nextPagination } : g
      )),
    }));
    chatStatus.value = {
      text: `已显示第 ${nextPagination?.currentPage || target.page} / ${nextPagination?.totalPages || target.page} 页`,
      tone: "ok",
    };
  } catch (error) {
    if (pageController === controller && (!(error instanceof Error) || error.name !== "AbortError")) {
      chatStatus.value = {
        text: error instanceof Error ? error.message : "换页失败",
        tone: "warn",
      };
    }
  } finally {
    if (pageController === controller) {
      pageController = null;
      chatPageBusy.value = false;
    }
  }
}

export function resetChat(): void {
  closeChat();
  chatHistories.value = { sulong: [], pangbao: [], dual: [] };
  activePersona.value = "sulong";
  activeChatMode.value = "single";
  chatWatchContext.value = null;
  pendingImages.value = [];
  chatStatus.value = { text: "", tone: "" };
}
