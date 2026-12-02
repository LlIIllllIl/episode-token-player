import { signal } from "@preact/signals";
import { processImageFile } from "../services/imageProcessor";
import { createSpeechController, toSpeechText } from "../services/speech";
import { consumeSse } from "../services/sse";
import { apiRequest, registerSessionReset, token } from "./session";
import { closeSheet, openSheet } from "./sheets";
import { confirmAction } from "./ui";
import type {
  ChatFeedContext,
  ChatMessage,
  ChatMode,
  ChatSearchGroup,
  ChatWatchContext,
  PaginationData,
  SearchResultItem,
  StatusTone,
} from "../types";

export type PersonaId = "sulong" | "pangbao";
export type ChatHistoryKey = PersonaId | "dual";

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
// 与后端 MAX_INPUT_IMAGE_CHARS 对齐：单张 data URL（含 Base64）不超过 1MB。
const MAX_IMAGE_DATA_CHARS = 1024 * 1024;
const MAX_RESPONSE_CHARS = 3000;
const MAX_HISTORY_RESULTS = 50;
const MAX_HISTORY_SEARCHES = 6;
const FEED_PLATFORMS = new Set(["instagram", "x", "weibo", "youtube", "bilibili"]);

let messageSeq = 0;
function nextMessageId(): string {
  return `msg-${Date.now()}-${++messageSeq}`;
}

export const activePersona = signal<PersonaId>("sulong");
export const activeChatMode = signal<ChatMode>("single");
export const chatHistories = signal<Record<ChatHistoryKey, ChatMessage[]>>({
  sulong: [],
  pangbao: [],
  dual: [],
});
export const chatBusy = signal<boolean>(false);
export const chatPageBusy = signal<boolean>(false);
export const chatStatus = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const pendingImages = signal<Array<{ id: string; dataUrl: string }>>([]);
export const speakingMessageId = signal<string>("");
export const speechSupported = signal<boolean>(false);
export const chatWatchContext = signal<ChatWatchContext | null>(null);
export const chatFeedContext = signal<ChatFeedContext | null>(null);

let requestController: AbortController | null = null;
let pageController: AbortController | null = null;

const speech = createSpeechController({
  onStateChange(speaking) {
    if (!speaking) {
      speakingMessageId.value = "";
    }
  },
});
speechSupported.value = speech.supported;

function cleanText(value: unknown, max: number): string {
  return typeof value === "string"
    ? value.replace(/[\r\n#`]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

export function normalizeWatchContextInput(input?: Partial<ChatWatchContext> | null): ChatWatchContext | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const dramaName = cleanText(input.dramaName, 60);
  const episodeTitle = cleanText(input.episodeTitle, 40);
  const progressText = cleanText(input.progressText, 20);
  if (!dramaName && !episodeTitle && !progressText) {
    return null;
  }
  return { dramaName, episodeTitle, progressText };
}

export function normalizeFeedContextInput(input?: ChatFeedContext | null): ChatFeedContext | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const idolName = cleanText(input.idolName, 40);
  const platform = FEED_PLATFORMS.has(String(input.platform)) ? input.platform : null;
  const excerpt = cleanText(input.excerpt, 240);
  if (!idolName || !platform || !excerpt) {
    return null;
  }
  return {
    idolName,
    platform,
    publishedAtText: cleanText(input.publishedAtText, 30) || undefined,
    excerpt,
  };
}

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

function updateHistory(key: ChatHistoryKey, updater: (prev: ChatMessage[]) => ChatMessage[]): void {
  const next = trimHistoryImages(
    trimHistoryToBudget(updater(chatHistories.value[key] || [])).slice(-MAX_MESSAGES),
  );
  chatHistories.value = { ...chatHistories.value, [key]: next };
}

function replaceHistoryMessage(
  key: ChatHistoryKey,
  messageId: string,
  updater: (message: ChatMessage) => ChatMessage,
): void {
  chatHistories.value = {
    ...chatHistories.value,
    [key]: (chatHistories.value[key] || []).map((message) => (
      message.id === messageId ? updater(message) : message
    )),
  };
}

export function currentHistoryKey(): ChatHistoryKey {
  return activeChatMode.value === "dual_theater" ? "dual" : activePersona.value;
}

export function stopSpeaking(): void {
  speakingMessageId.value = "";
  speech.stop();
}

export function toggleSpeakMessage(messageId: string, content: string): void {
  if (!speech.supported) {
    return;
  }
  if (speakingMessageId.value === messageId && speech.isSpeaking()) {
    stopSpeaking();
    return;
  }
  if (!toSpeechText(content)) {
    return;
  }
  speakingMessageId.value = messageId;
  speech.speak(content);
}

export interface OpenChatOptions {
  persona?: PersonaId;
  mode?: ChatMode;
  watchContext?: Partial<ChatWatchContext> | null;
  feedContext?: ChatFeedContext | null;
}

export function openChatSheet(options: OpenChatOptions = {}): void {
  stopSpeaking();
  if (options.persona) {
    activePersona.value = options.persona;
  }
  activeChatMode.value = options.mode === "dual_theater" ? "dual_theater" : "single";
  chatWatchContext.value = normalizeWatchContextInput(options.watchContext);
  chatFeedContext.value = normalizeFeedContextInput(options.feedContext);
  chatStatus.value = { text: "", tone: "" };
  openSheet("chat");
}

export function switchChatPersona(next: PersonaId): void {
  if (chatBusy.value || !PERSONAS[next]) {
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
  if (chatBusy.value || activeChatMode.value === mode) {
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

export function dismissChatFeedContext(): void {
  chatFeedContext.value = null;
}

export function closeChatSheet(): void {
  closeSheet("chat");
  chatWatchContext.value = null;
  chatFeedContext.value = null;
  requestController?.abort();
  pageController?.abort();
  requestController = null;
  pageController = null;
  chatBusy.value = false;
  chatPageBusy.value = false;
  stopSpeaking();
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

function normalizeChatPagination(value: unknown): PaginationData | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const source = value as Record<string, unknown>;
  const currentPage = Number(source.currentPage || 1);
  const rawTotalPages = Number(source.totalPages || currentPage);
  const totalPages = Number.isSafeInteger(rawTotalPages) && rawTotalPages >= currentPage
    ? rawTotalPages
    : currentPage;
  const normalizeTarget = (target: unknown): PaginationData["previous"] => {
    if (!target || typeof target !== "object") {
      return null;
    }
    const entry = target as Record<string, unknown>;
    const page = Number(entry.page);
    const url = String(entry.url || "").trim();
    return Number.isSafeInteger(page) && page > 0 && url ? { page, url } : null;
  };
  const previous = normalizeTarget(source.previous);
  const next = normalizeTarget(source.next);
  if (!Number.isSafeInteger(currentPage) || currentPage < 1) {
    return null;
  }
  if (totalPages <= 1 && !previous && !next) {
    return null;
  }
  return { currentPage, totalPages, previous, next };
}

function normalizeHistoryForRequest(history: ChatMessage[]): Array<{
  role: "user" | "assistant";
  content: string;
  images?: string[];
}> {
  return history
    .filter((message) => (
      message
      && (message.role === "user" || message.role === "assistant")
      && typeof message.content === "string"
      && message.content.trim()
    ))
    .slice(-(MAX_MESSAGES - 1))
    .map((message) => {
      const images = message.role === "user" && Array.isArray(message.images)
        ? message.images.filter((src) => typeof src === "string" && src).slice(0, MAX_HISTORY_IMAGES)
        : [];
      const content = message.content.trim();
      return images.length > 0
        ? { role: message.role, content, images }
        : { role: message.role, content };
    });
}

function readSearchItems(value: unknown): SearchResultItem[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((entry) => ({
      title: String(entry.title || entry.name || "").trim().slice(0, 120),
      detailUrl: String(entry.detailUrl || "").trim().slice(0, 1000),
      cover: String(entry.cover || "").trim().slice(0, 2048) || undefined,
      remark: String(entry.remark || "").trim().slice(0, 160) || undefined,
      meta: String(entry.meta || "").trim().slice(0, 160) || undefined,
      actors: String(entry.actors || "").trim().slice(0, 240) || undefined,
      channelId: String(entry.channelId || "").trim().slice(0, 80) || undefined,
      channelName: String(entry.channelName || "").trim().slice(0, 80) || undefined,
      sourceName: String(entry.sourceName || "").trim().slice(0, 80) || undefined,
    }))
    .filter((item) => item.title && item.detailUrl)
    .slice(-MAX_HISTORY_RESULTS);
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

  updateHistory(requestHistoryKey, (prev) => [...prev, userMsg]);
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
    const historyForRequest = (chatHistories.value[requestHistoryKey] || []).filter((message) => message.id !== assistantId);
    const body: Record<string, unknown> = {
      persona: requestMode === "dual_theater" ? "sulong" : requestPersona,
      messages: normalizeHistoryForRequest(historyForRequest),
    };
    if (requestMode === "dual_theater") {
      body.mode = "dual_theater";
    }
    if (chatWatchContext.value) {
      body.watchContext = chatWatchContext.value;
    }
    if (chatFeedContext.value) {
      body.feedContext = chatFeedContext.value;
    }

    const response = await apiRequest<Response>("/api/chat", {
      method: "POST",
      body,
      signal: controller.signal,
      rawResponse: true,
    });

    // rawResponse 的调用方自行兜底非 200：优先透出服务端 JSON 错误文案。
    if (!response.ok) {
      let message = `AI 服务暂时不可用（${response.status}）`;
      try {
        const data = await response.clone().json() as { message?: unknown } | null;
        if (data && typeof data.message === "string" && data.message.trim()) {
          message = data.message.trim();
        }
      } catch {
        // 非 JSON 错误体保留通用文案。
      }
      throw new Error(message);
    }

    await consumeSse(response, {
      delta(raw) {
        const data = raw as { content?: unknown } | null;
        const delta = typeof data?.content === "string" ? data.content : "";
        if (!delta || requestController !== controller) {
          return;
        }
        const nextContent = accumulatedContent + delta;
        if (nextContent.length > MAX_RESPONSE_CHARS) {
          throw new Error("AI 回应过长，已自动停止");
        }
        accumulatedContent = nextContent;
        replaceHistoryMessage(requestHistoryKey, assistantId, (message) => ({
          ...message,
          content: accumulatedContent,
          noteText: undefined,
        }));
      },
      activity(raw) {
        if (requestController !== controller || accumulatedContent) {
          return;
        }
        const data = raw as { action?: unknown; query?: unknown } | null;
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
          replaceHistoryMessage(requestHistoryKey, assistantId, (message) => ({
            ...message,
            noteText: statusLabel,
          }));
        }
      },
      image(raw) {
        const data = raw as { result?: unknown } | null;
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
        replaceHistoryMessage(requestHistoryKey, assistantId, (message) => ({
          ...message,
          images: accumulatedImages,
        }));
      },
      results(raw) {
        const data = raw as { items?: unknown; keyword?: unknown; pagination?: unknown } | null;
        const items = readSearchItems(data?.items);
        if (requestController !== controller || items.length === 0) {
          return;
        }
        const group: ChatSearchGroup = {
          keyword: String(data?.keyword || "").trim(),
          pagination: normalizeChatPagination(data?.pagination),
          results: items,
        };
        accumulatedSearches = [...accumulatedSearches, group].slice(-MAX_HISTORY_SEARCHES);
        replaceHistoryMessage(requestHistoryKey, assistantId, (message) => ({
          ...message,
          searches: accumulatedSearches,
        }));
      },
      done() {
        receivedDone = true;
      },
      error(raw) {
        const data = raw as { message?: unknown } | null;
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

    replaceHistoryMessage(requestHistoryKey, assistantId, (message) => ({
      ...message,
      streaming: false,
      noteText: undefined,
    }));
  } catch (error) {
    if (requestController !== controller) {
      return;
    }
    if (error instanceof Error && error.name === "AbortError") {
      if (accumulatedContent.trim()) {
        replaceHistoryMessage(requestHistoryKey, assistantId, (message) => ({
          ...message,
          streaming: false,
          noteText: "（已停下）",
        }));
      } else {
        chatHistories.value = {
          ...chatHistories.value,
          [requestHistoryKey]: (chatHistories.value[requestHistoryKey] || []).filter((message) => message.id !== assistantId),
        };
      }
      chatStatus.value = { text: "已停止生成", tone: "warn" };
    } else if (accumulatedContent.trim()) {
      replaceHistoryMessage(requestHistoryKey, assistantId, (message) => ({
        ...message,
        streaming: false,
        noteText: "（连接中断，回答不完整）",
      }));
      chatStatus.value = { text: "这次没接上，可以再发一次", tone: "warn" };
    } else {
      const message = error instanceof Error ? error.message : "AI 对话暂时不可用";
      replaceHistoryMessage(requestHistoryKey, assistantId, (current) => ({
        ...current,
        streaming: false,
        error: true,
        content: message,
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
  const message = (chatHistories.value[historyKey] || []).find((item) => item.id === messageId);
  const group = message?.searches?.[groupIndex];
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
    const data = await apiRequest<{ results?: unknown; pagination?: unknown }>(
      `/api/search?${params.toString()}`,
      { signal: controller.signal },
    );
    if (pageController !== controller) {
      return;
    }
    const items = readSearchItems(data?.results);
    if (items.length === 0) {
      throw new Error("这一页没有可用结果");
    }
    const nextPagination = normalizeChatPagination(data.pagination);
    replaceHistoryMessage(historyKey, messageId, (current) => ({
      ...current,
      searches: (current.searches || []).map((entry, index) => (
        index === groupIndex ? { ...entry, results: items, pagination: nextPagination, paging: false } : entry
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
  requestController?.abort();
  pageController?.abort();
  requestController = null;
  pageController = null;
  closeSheet("chat");
  chatHistories.value = { sulong: [], pangbao: [], dual: [] };
  activePersona.value = "sulong";
  activeChatMode.value = "single";
  chatWatchContext.value = null;
  chatFeedContext.value = null;
  pendingImages.value = [];
  chatStatus.value = { text: "", tone: "" };
  chatBusy.value = false;
  chatPageBusy.value = false;
  stopSpeaking();
}

registerSessionReset(resetChat);
