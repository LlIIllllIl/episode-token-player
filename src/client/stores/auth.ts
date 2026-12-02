import { signal } from "@preact/signals";
import { ApiError, errorStatusCode } from "../services/apiClient";
import { loadIdols, resetIdols } from "./idols";
import { loadRecentPlays, loadWatchlist, resetLibrary } from "./library";
import { setRoute } from "./router";
import {
  apiRequest,
  authSessionSerial,
  bumpAuthSessionSerial,
  clearSessionToken,
  runSessionResets,
  saveSessionToken,
  token,
} from "./session";
import type { AuthStatus, StatusTone, UpdateAnnouncement, VerifyResponse } from "../types";

export const authStatus = signal<AuthStatus>("checking");
export const aiChatEnabled = signal<boolean>(false);
export const loginSubmitting = signal<boolean>(false);
export const loginMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const announcement = signal<UpdateAnnouncement | null>(null);

const ANNOUNCEMENT_COOKIE = "etp_announcement_seen";

function readCookie(name: string): string {
  if (typeof document === "undefined") {
    return "";
  }
  for (const part of String(document.cookie || "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return "";
}

function writeCookie(name: string, value: string): void {
  if (typeof document === "undefined") {
    return;
  }
  const secure = globalThis.location?.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value || "").trim().slice(0, maxLength);
}

export function normalizeAnnouncement(raw: unknown): UpdateAnnouncement | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const source = raw as Record<string, unknown>;
  const id = cleanText(source.id, 80);
  const title = cleanText(source.title, 120);
  if (!id || !title) {
    return null;
  }
  const items = Array.isArray(source.items)
    ? source.items.map((item) => cleanText(item, 240)).filter(Boolean).slice(0, 12)
    : [];
  return {
    id,
    label: cleanText(source.label, 40),
    title,
    summary: cleanText(source.summary, 500),
    items,
  };
}

function maybeShowAnnouncement(raw: unknown): void {
  const normalized = normalizeAnnouncement(raw);
  if (!normalized || readCookie(ANNOUNCEMENT_COOKIE) === normalized.id) {
    announcement.value = null;
    return;
  }
  announcement.value = normalized;
}

export function dismissAnnouncement(): void {
  const current = announcement.value;
  if (!current) {
    return;
  }
  writeCookie(ANNOUNCEMENT_COOKIE, current.id);
  announcement.value = null;
}

function hydrateSiteData(): void {
  void loadIdols();
  void loadRecentPlays({ loading: false });
  void loadWatchlist({ loading: false });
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
    authStatus.value = "authenticated";
    hydrateSiteData();
    maybeShowAnnouncement(data.announcement);
  } catch (error) {
    if (authSessionSerial.value !== sessionSerial || token.value !== sessionToken) {
      return;
    }
    const statusCode = errorStatusCode(error);
    if (statusCode === 401) {
      clearSessionToken();
      loginMessage.value = { text: "暗号已失效，请重新输入", tone: "warn" };
    } else {
      // 429 / 断网 / 超时一律保留本地 token，避免把暂时性故障误判为口令失效。
      const message = error instanceof ApiError && error.message
        ? error.message
        : "暂时无法连接服务器，请稍后重试";
      loginMessage.value = { text: message, tone: "warn" };
    }
    authStatus.value = "guest";
  }
}

export async function login(rawToken: string): Promise<boolean> {
  const nextToken = String(rawToken || "").trim();
  if (!nextToken) {
    loginMessage.value = { text: "请输入暗号", tone: "warn" };
    return false;
  }

  const previousToken = token.value;
  const sessionSerial = bumpAuthSessionSerial();
  token.value = nextToken;
  loginSubmitting.value = true;
  loginMessage.value = { text: "", tone: "" };

  try {
    const data = await apiRequest<VerifyResponse>("/api/verify");
    if (authSessionSerial.value !== sessionSerial || token.value !== nextToken) {
      return false;
    }
    saveSessionToken(nextToken);
    aiChatEnabled.value = Boolean(data.aiChatEnabled);
    authStatus.value = "authenticated";
    setRoute("stage");
    hydrateSiteData();
    maybeShowAnnouncement(data.announcement);
    loginMessage.value = { text: "", tone: "" };
    return true;
  } catch (error) {
    if (authSessionSerial.value !== sessionSerial || token.value !== nextToken) {
      return false;
    }
    const statusCode = errorStatusCode(error);
    if (statusCode === 401) {
      token.value = "";
      clearSessionToken();
      loginMessage.value = { text: error instanceof Error ? error.message : "暗号错误，请重试", tone: "warn" };
    } else {
      token.value = previousToken;
      loginMessage.value = {
        text: error instanceof ApiError && error.message
          ? error.message
          : "暂时无法连接服务器，请稍后重试",
        tone: "warn",
      };
    }
    authStatus.value = "guest";
    return false;
  } finally {
    loginSubmitting.value = false;
  }
}

export function logout(): void {
  runSessionResets();
  bumpAuthSessionSerial();
  clearSessionToken();
  resetIdols();
  resetLibrary();
  authStatus.value = "guest";
  aiChatEnabled.value = false;
  announcement.value = null;
  loginSubmitting.value = false;
  loginMessage.value = { text: "", tone: "" };
  setRoute("stage");
}
