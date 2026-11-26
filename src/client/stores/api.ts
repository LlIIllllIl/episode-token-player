import { buildImportPath, createApiClient } from "@legacy/services/api-client.js";
import { STORAGE_KEYS } from "@legacy/core/constants.js";
import { signal } from "@preact/signals";

function readInitialToken(): string {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEYS.token) || "";
  } catch {
    return "";
  }
}

export const token = signal<string>(readInitialToken());
export const authSessionSerial = signal<number>(0);

export function bumpAuthSessionSerial(): number {
  authSessionSerial.value += 1;
  return authSessionSerial.value;
}

export const apiRequest = createApiClient(() => token.value);
export { buildImportPath };
