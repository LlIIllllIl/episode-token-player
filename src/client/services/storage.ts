const memoryFallback = new Map<string, string>();
let storageAvailable: boolean | null = null;

export const STORAGE_KEYS = {
  token: "etp-player-token",
  era: "etp-era-v3",
  prefs: "etp-prefs-v3",
  journal: "etp-journal-v3",
  searchHistory: "etp-search-history-v3",
  savedFeed: "etp-saved-feed-v3",
  customMilestones: "etp-custom-milestones-v3",
  danmaku: "etp-danmaku-v3",
  vaultSecret: "etp-vault-secret-v3",
  feedView: "etp-feed-view-v3",
  likedFeed: "etp-liked-feed-v3",
  oracle: "etp-oracle-v3",
} as const;

function resolveStorage(): Storage | null {
  if (storageAvailable === false) {
    return null;
  }
  try {
    const storage = globalThis.localStorage;
    if (!storage) {
      storageAvailable = false;
      return null;
    }
    const probeKey = "__etp_storage_probe__";
    storage.setItem(probeKey, "1");
    storage.removeItem(probeKey);
    storageAvailable = true;
    return storage;
  } catch {
    storageAvailable = false;
    return null;
  }
}

export function readRaw(key: string): string | null {
  const storage = resolveStorage();
  if (storage) {
    try {
      return storage.getItem(key);
    } catch {
      // 隐私模式下读取也可能抛 SecurityError。
    }
  }
  return memoryFallback.get(key) ?? null;
}

export function writeRaw(key: string, value: string): void {
  memoryFallback.set(key, value);
  const storage = resolveStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // QuotaExceededError：保留内存态，页面功能不中断。
  }
}

export function removeRaw(key: string): void {
  memoryFallback.delete(key);
  const storage = resolveStorage();
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(key);
  } catch {
    // 忽略删除失败。
  }
}

export function readJson<T>(key: string, fallback: T): T {
  const raw = readRaw(key);
  if (!raw) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    writeRaw(key, JSON.stringify(value));
  } catch {
    // 循环引用等序列化异常不影响调用方。
  }
}

export function readToken(): string {
  return readRaw(STORAGE_KEYS.token) || "";
}

export function saveToken(token: string): void {
  if (token) {
    writeRaw(STORAGE_KEYS.token, token);
  } else {
    removeRaw(STORAGE_KEYS.token);
  }
}

export function clearToken(): void {
  removeRaw(STORAGE_KEYS.token);
}
