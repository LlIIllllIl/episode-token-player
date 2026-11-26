import type { ChatMessage, ChatSearchGroup, MascotId, PaginationData, PaginationTarget, SearchResultItem } from "../types";

export const CHAT_SESSION_KEY = "etp-mascot-chat-v1";
const MAX_SESSION_CHARS = 256 * 1024;
const MAX_MESSAGES = 24;
const MAX_TEXT_CHARS = 13000;
type Histories = Record<MascotId, ChatMessage[]>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown, max = 2048): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function url(value: unknown): string {
  const raw = text(value).trim();
  return /^(https?:\/\/|\/|\?)/i.test(raw) ? raw : "";
}

function pageTarget(value: unknown): PaginationTarget | null {
  const target = record(value);
  const page = Number(target.page);
  const href = url(target.url);
  return Number.isSafeInteger(page) && page > 0 && href ? { page, url: href } : null;
}

function pagination(value: unknown): PaginationData | null {
  if (!value || typeof value !== "object") return null;
  const data = record(value);
  const positiveInteger = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : 1;
  return {
    currentPage: positiveInteger(data.currentPage),
    totalPages: positiveInteger(data.totalPages),
    previous: pageTarget(data.previous),
    next: pageTarget(data.next),
  };
}

function searches(value: unknown): ChatSearchGroup[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-6).flatMap((entry) => {
    const group = record(entry);
    const results: SearchResultItem[] = [];
    for (const item of (Array.isArray(group.results) ? group.results.slice(0, 50) : [])) {
      const source = record(item);
      const title = text(source.title, 300);
      const detailUrl = url(source.detailUrl);
      if (!title.trim() || !detailUrl) continue;
      results.push({
        title, detailUrl, cover: url(source.cover),
        remark: text(source.remark, 300), meta: text(source.meta, 300),
        actors: text(source.actors, 500), desc: text(source.desc, 1000),
        channelId: text(source.channelId, 100), channelName: text(source.channelName, 100),
        sourceName: text(source.sourceName, 120),
      });
    }
    return results.length ? [{ keyword: text(group.keyword, 300), pagination: pagination(group.pagination), results }] : [];
  });
}

function history(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const messages: ChatMessage[] = [];
  let remaining = MAX_TEXT_CHARS;
  for (const entry of value.slice(-MAX_MESSAGES).reverse()) {
    const source = record(entry);
    if (source.role !== "user" && source.role !== "assistant") continue;
    const id = text(source.id, 100);
    const content = text(source.content, MAX_TEXT_CHARS);
    if (!id || content.length > remaining) continue;
    const groups = searches(source.searches);
    if (!content && !groups.length) continue;
    remaining -= content.length;
    // 仅保存文本和白名单搜片字段；不保存附件、Base64、流式状态和分页请求状态。
    messages.unshift({
      id, role: source.role, content,
      ...(groups.length ? { searches: groups } : {}),
      ...(source.error === true ? { error: true } : {}),
    });
  }
  return messages;
}

export function readChatHistories(): Histories {
  try {
    const raw = globalThis.sessionStorage?.getItem(CHAT_SESSION_KEY);
    if (!raw || raw.length > MAX_SESSION_CHARS) return { sulong: [], pangbao: [] };
    const data = record(JSON.parse(raw));
    return { sulong: history(data.sulong), pangbao: history(data.pangbao) };
  } catch {
    return { sulong: [], pangbao: [] };
  }
}

export function persistChatHistories(histories: Histories): void {
  try {
    const storage = globalThis.sessionStorage;
    if (!storage) return;
    const snapshot = { sulong: history(histories.sulong), pangbao: history(histories.pangbao) };
    let serialized = JSON.stringify(snapshot);
    // 除消息数和文字预算外，再限制总快照体积，搜片结果也不能挤占整个会话配额。
    while (serialized.length > MAX_SESSION_CHARS) {
      const persona = snapshot.sulong.length >= snapshot.pangbao.length ? "sulong" : "pangbao";
      snapshot[persona].shift();
      serialized = JSON.stringify(snapshot);
    }
    if (!snapshot.sulong.length && !snapshot.pangbao.length) storage.removeItem(CHAT_SESSION_KEY);
    else storage.setItem(CHAT_SESSION_KEY, serialized);
  } catch {
    // 隐私模式、存储禁用和配额不足不影响当前内存对话，也不保留过期的历史快照。
    try { globalThis.sessionStorage?.removeItem(CHAT_SESSION_KEY); } catch { /* 存储不可用。 */ }
  }
}
