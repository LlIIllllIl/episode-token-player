import { clearPlaybackCache, clearToken, saveToken } from "@legacy/services/storage.js";
import {
  createUpdateAnnouncementCookie,
  hasSeenUpdateAnnouncement,
  normalizeUpdateAnnouncement,
} from "@legacy/features/update-announcement.js";
import { signal } from "@preact/signals";
import type { AuthStatus, StatusTone, UpdateAnnouncement } from "../types";
import { apiRequest, authSessionSerial, bumpAuthSessionSerial, token } from "./api";
import { resetChat } from "./chat";
import { triggerTicketPunch } from "./fan";
import { resetLibrary } from "./library";
import { openSearchPage, resetPlayer, restoreSavedPlayback, routeToCurrentHash } from "./player";
import { setRoute } from "./router";
import { clearSearchResults } from "./search";
import { resetVodSources } from "./vodSources";

export const authStatus = signal<AuthStatus>("checking");
export const aiChatEnabled = signal<boolean>(false);
export const loginSubmitting = signal<boolean>(false);
export const loginMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const announcement = signal<UpdateAnnouncement | null>(null);

interface VerifyResponse {
  ok: boolean;
  aiChatEnabled?: boolean;
  announcement?: unknown;
}

function maybeShowAnnouncement(raw: unknown): boolean {
  const normalized = normalizeUpdateAnnouncement(raw);
  if (!normalized || typeof document === "undefined") {
    announcement.value = null;
    return false;
  }
  if (hasSeenUpdateAnnouncement(document.cookie || "", normalized.id)) {
    announcement.value = null;
    return false;
  }
  announcement.value = normalized;
  return true;
}

export function dismissAnnouncement(): void {
  const current = announcement.value;
  if (!current) {
    return;
  }
  if (typeof document !== "undefined") {
    document.cookie = createUpdateAnnouncementCookie(current.id, {
      secure: globalThis.location?.protocol === "https:",
    });
  }
  announcement.value = null;
}

export async function boot(): Promise<void> {
  if (!token.value) {
    authStatus.value = "guest";
    return;
  }

  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  authStatus.value = "checking";

  try {
    const data = await apiRequest<VerifyResponse>("/api/verify");
    if (authSessionSerial.value !== sessionSerial || token.value !== sessionToken) {
      return;
    }
    aiChatEnabled.value = Boolean(data.aiChatEnabled);
    restoreSavedPlayback();
    authStatus.value = "authenticated";
    routeToCurrentHash();
    maybeShowAnnouncement(data.announcement);
  } catch (error) {
    if (authSessionSerial.value !== sessionSerial || token.value !== sessionToken) {
      return;
    }
    const err = error as Error & { statusCode?: number; status?: number };
    const statusCode = Number(err?.statusCode ?? err?.status ?? 0);
    if (statusCode === 401) {
      token.value = "";
      clearToken();
      loginMessage.value = { text: "暗号已失效，请重新输入", tone: "warn" };
    } else {
      loginMessage.value = {
        text: statusCode === 429
          ? (err?.message || "尝试次数过多，请稍后再试")
          : (err?.message || "暂时无法连接服务器，请稍后重试"),
        tone: "warn",
      };
    }
    authStatus.value = "guest";
  }
}

export async function login(rawToken: string): Promise<void> {
  const nextToken = rawToken.trim();
  if (!nextToken) {
    loginMessage.value = { text: "请输入暗号", tone: "warn" };
    return;
  }

  const sessionSerial = bumpAuthSessionSerial();
  token.value = nextToken;
  loginSubmitting.value = true;
  loginMessage.value = { text: "", tone: "" };

  try {
    const data = await apiRequest<VerifyResponse>("/api/verify");
    if (authSessionSerial.value !== sessionSerial || token.value !== nextToken) {
      return;
    }
    aiChatEnabled.value = Boolean(data.aiChatEnabled);
    saveToken(nextToken);
    authStatus.value = "authenticated";
    openSearchPage();
    const announcementShown = maybeShowAnnouncement(data.announcement);
    if (!announcementShown && typeof triggerTicketPunch === "function") {
      triggerTicketPunch();
    }
  } catch (error) {
    if (authSessionSerial.value !== sessionSerial || token.value !== nextToken) {
      return;
    }
    const err = error as Error;
    token.value = "";
    clearToken();
    authStatus.value = "guest";
    loginMessage.value = { text: err.message || "暗号错误，请重试", tone: "warn" };
  } finally {
    loginSubmitting.value = false;
  }
}

export function logout(): void {
  resetPlayer();
  resetLibrary();
  clearSearchResults();
  resetVodSources();
  resetChat();
  bumpAuthSessionSerial();
  token.value = "";
  clearToken();
  clearPlaybackCache();
  announcement.value = null;
  aiChatEnabled.value = false;
  loginMessage.value = { text: "", tone: "" };
  authStatus.value = "guest";
  setRoute("search", { updateHash: false });
}
