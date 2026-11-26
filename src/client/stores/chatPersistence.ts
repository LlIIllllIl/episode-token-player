import type { ChatMessage, MascotId } from "../types";

export const CHAT_SESSION_KEY = "etp-mascot-chat-v1";
type Histories = Record<MascotId, ChatMessage[]>;

function emptyHistories(): Histories {
  return { sulong: [], pangbao: [] };
}

function clearLegacyChatSession(): void {
  try {
    globalThis.sessionStorage?.removeItem(CHAT_SESSION_KEY);
  } catch {
    // 忽略隐私模式或禁用存储时的异常。
  }
  try {
    globalThis.localStorage?.removeItem(CHAT_SESSION_KEY);
  } catch {
    // 忽略隐私模式或禁用存储时的异常。
  }
}

export function readChatHistories(): Histories {
  clearLegacyChatSession();
  return emptyHistories();
}

export function persistChatHistories(_histories?: Histories): void {
  clearLegacyChatSession();
}
