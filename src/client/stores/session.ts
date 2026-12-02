import { signal } from "@preact/signals";
import { createApiClient } from "../services/apiClient";
import {
  clearToken as clearStoredToken,
  readToken,
  saveToken as saveStoredToken,
} from "../services/storage";

export const token = signal<string>(readToken());
export const authSessionSerial = signal<number>(0);

export const apiRequest = createApiClient(() => token.value);

export function bumpAuthSessionSerial(): number {
  authSessionSerial.value += 1;
  return authSessionSerial.value;
}

export function saveSessionToken(nextToken: string): void {
  token.value = nextToken;
  saveStoredToken(nextToken);
}

export function clearSessionToken(): void {
  token.value = "";
  clearStoredToken();
}

const sessionResetHandlers = new Set<() => void>();

export function registerSessionReset(handler: () => void): () => void {
  sessionResetHandlers.add(handler);
  return () => sessionResetHandlers.delete(handler);
}

export function runSessionResets(): void {
  for (const handler of sessionResetHandlers) {
    try {
      handler();
    } catch {
      // 单个状态模块清理失败不能阻断退出登录。
    }
  }
}
