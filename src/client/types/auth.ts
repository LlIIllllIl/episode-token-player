export type AuthStatus = "checking" | "guest" | "authenticated";

export type StatusTone = "" | "ok" | "warn" | "error";

export interface UpdateAnnouncement {
  id: string;
  label: string;
  title: string;
  summary: string;
  items: readonly string[];
}

export interface VerifyResponse {
  ok: boolean;
  aiChatEnabled?: boolean;
  announcement?: unknown;
}

export interface SessionProfile {
  nickname: string;
}
