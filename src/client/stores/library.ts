import { createSerialTaskQueue } from "@legacy/core/serial-task-queue.js";
import { mergeRecentPlay, normalizeRecentPlays } from "@legacy/core/recent-plays.js";
import {
  canonicalWatchlistUrl,
  findWatchlistItem,
  mergeWatchlistItem,
  normalizeWatchlistItems,
} from "@legacy/core/watchlist.js";
import { computed, signal } from "@preact/signals";
import type { RecentPlayItem, StatusTone, WatchlistItem } from "../types";
import { apiRequest, authSessionSerial, token } from "./api";
import { confirmAction, showToast } from "./toast";

export type LibraryTab = "recent" | "watchlist" | "journal";

export const recentPlays = signal<RecentPlayItem[]>([]);
export const watchlist = signal<WatchlistItem[]>([]);
export const activeLibraryTab = signal<LibraryTab>("recent");
export const librarySheetOpen = signal<boolean>(false);

export const recentLoading = signal<boolean>(false);
export const recentMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const recentError = signal<boolean>(false);
export const recentBusyId = signal<string>("");

export const watchlistLoading = signal<boolean>(false);
export const watchlistMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const watchlistError = signal<boolean>(false);
export const watchlistBusyId = signal<string>("");
export const togglingWatchlistUrls = signal<Set<string>>(new Set());

export const libraryTotalCount = computed(() => recentPlays.value.length + watchlist.value.length);

let libraryTabSelectedByUser = false;
let recentLibraryLoadSettled = false;
let watchlistLibraryLoadSettled = false;
let initialLibraryTabResolved = false;

let recentLoadSerial = 0;
let watchlistLoadSerial = 0;
let recentClearGeneration = 0;
let recentClearPending = false;
let recentRemovalSerial = 0;
let watchlistRemovalSerial = 0;
let watchlistClearGeneration = 0;
let watchlistClearPending = false;

const pendingRecentRemovalUrls = new Map<string, number>();
const pendingWatchlistRemovalUrls = new Map<string, number>();
const suppressedPlaybackUrls = new Set<string>();

export const enqueueRecentMutation = createSerialTaskQueue();
export const enqueueWatchlistMutation = createSerialTaskQueue();

export function getRecentClearGeneration(): number {
  return recentClearGeneration;
}

export function isRecentWriteBlocked(detailUrl: string, clearGeneration: number): boolean {
  return (
    recentClearGeneration !== clearGeneration
    || recentClearPending
    || pendingRecentRemovalUrls.has(detailUrl)
  );
}

export function isPlaybackSuppressedForUrl(detailUrl: string): boolean {
  return suppressedPlaybackUrls.has(detailUrl);
}

export function clearPlaybackSuppression(detailUrl?: string): void {
  if (detailUrl) {
    suppressedPlaybackUrls.delete(detailUrl);
  } else {
    suppressedPlaybackUrls.clear();
  }
}

export function isWatchlisted(detailUrl?: string): boolean {
  return Boolean(detailUrl && findWatchlistItem(watchlist.value, detailUrl));
}

export function isWatchlistToggling(detailUrl?: string): boolean {
  const canonical = canonicalWatchlistUrl(detailUrl);
  return Boolean(canonical && togglingWatchlistUrls.value.has(canonical));
}

function resolveAutoTab(): void {
  if (
    !libraryTabSelectedByUser
    && initialLibraryTabResolved
    && recentPlays.value.length > 0
  ) {
    activeLibraryTab.value = "recent";
    return;
  }

  if (
    !libraryTabSelectedByUser
    && !initialLibraryTabResolved
    && recentLibraryLoadSettled
    && watchlistLibraryLoadSettled
  ) {
    activeLibraryTab.value = recentPlays.value.length > 0 || watchlist.value.length === 0
      ? "recent"
      : "watchlist";
    initialLibraryTabResolved = true;
  }
}

export function setLibraryTab(tab: LibraryTab, userInitiated = true): void {
  activeLibraryTab.value = tab;
  if (userInitiated) {
    libraryTabSelectedByUser = true;
  }
}

export function openLibrarySheet(initialTab?: LibraryTab): void {
  if (initialTab) {
    // 用户明确要看的 Tab 必须同步标记，否则异步 recent-plays 返回后
    // resolveAutoTab() 会把「观影手账」抢回「继续观看」。
    setLibraryTab(initialTab, true);
  }
  librarySheetOpen.value = true;
  void loadWatchlist({ loading: watchlist.value.length === 0 });
  void loadRecentPlays({ loading: recentPlays.value.length === 0 });
}

export function closeLibrarySheet(): void {
  librarySheetOpen.value = false;
}

export function commitSyncedRecentPlay(item: unknown, clearGeneration: number, detailUrl: string): void {
  if (isRecentWriteBlocked(detailUrl, clearGeneration) || !item) {
    return;
  }
  recentLoadSerial += 1;
  recentPlays.value = mergeRecentPlay(recentPlays.value, item);
  resolveAutoTab();
}

export async function loadRecentPlays({ loading = recentPlays.value.length === 0 } = {}): Promise<void> {
  const requestSerial = ++recentLoadSerial;
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;

  if (loading) {
    recentLoading.value = true;
    recentError.value = false;
    recentMessage.value = { text: "正在同步…", tone: "" };
  }

  try {
    const data = await apiRequest<{ items?: unknown[] }>("/api/recent-plays");
    if (
      requestSerial !== recentLoadSerial
      || token.value !== sessionToken
      || authSessionSerial.value !== sessionSerial
    ) {
      return;
    }
    const items = normalizeRecentPlays(data.items);
    recentPlays.value = items;
    recentLoading.value = false;
    recentError.value = false;
    recentLibraryLoadSettled = true;
    recentMessage.value = items.length > 0
      ? { text: `${items.length} 条已同步`, tone: "ok" }
      : { text: "播放任意一集后会出现在这里", tone: "" };
    resolveAutoTab();
  } catch (error) {
    if (
      requestSerial !== recentLoadSerial
      || token.value !== sessionToken
      || authSessionSerial.value !== sessionSerial
    ) {
      return;
    }
    recentLoading.value = false;
    recentLibraryLoadSettled = true;
    const msg = error instanceof Error ? error.message : "最近播放暂时没同步上";
    if (recentPlays.value.length > 0) {
      recentMessage.value = { text: msg, tone: "warn" };
    } else {
      recentError.value = true;
      recentMessage.value = { text: msg, tone: "warn" };
    }
    resolveAutoTab();
  }
}

export async function loadWatchlist({ loading = watchlist.value.length === 0 } = {}): Promise<void> {
  const requestSerial = ++watchlistLoadSerial;
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;

  if (loading) {
    watchlistLoading.value = true;
    watchlistError.value = false;
    watchlistMessage.value = { text: "正在同步…", tone: "" };
  }

  try {
    const data = await apiRequest<{ items?: unknown[] }>("/api/watchlist");
    if (
      requestSerial !== watchlistLoadSerial
      || token.value !== sessionToken
      || authSessionSerial.value !== sessionSerial
    ) {
      return;
    }
    const items = normalizeWatchlistItems(data.items);
    watchlist.value = items;
    watchlistLoading.value = false;
    watchlistError.value = false;
    watchlistLibraryLoadSettled = true;
    watchlistMessage.value = items.length > 0
      ? { text: `${items.length} 部待看`, tone: "ok" }
      : { text: "从搜索结果加入，想看时随时打开", tone: "" };
    resolveAutoTab();
  } catch (error) {
    if (
      requestSerial !== watchlistLoadSerial
      || token.value !== sessionToken
      || authSessionSerial.value !== sessionSerial
    ) {
      return;
    }
    watchlistLoading.value = false;
    watchlistLibraryLoadSettled = true;
    const msg = error instanceof Error ? error.message : "待看清单暂时没同步上";
    if (watchlist.value.length > 0) {
      watchlistMessage.value = { text: msg, tone: "warn" };
    } else {
      watchlistError.value = true;
      watchlistMessage.value = { text: msg, tone: "warn" };
    }
    resolveAutoTab();
  }
}

export async function toggleWatchlist(
  candidateInput: {
    detailUrl?: string;
    dramaName?: string;
    title?: string;
    cover?: string;
    remark?: string;
    meta?: string;
    actors?: string;
  },
  onStatus?: (text: string, tone: StatusTone) => void,
): Promise<void> {
  const detailUrl = canonicalWatchlistUrl(String(candidateInput.detailUrl || "").trim());
  const dramaName = String(candidateInput.dramaName || candidateInput.title || "").trim();
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;

  if (!detailUrl || !dramaName || !sessionToken) {
    return;
  }

  const nextBusy = new Set(togglingWatchlistUrls.value);
  nextBusy.add(detailUrl);
  togglingWatchlistUrls.value = nextBusy;

  try {
    const result = await enqueueWatchlistMutation(async () => {
      if (
        token.value !== sessionToken
        || authSessionSerial.value !== sessionSerial
        || watchlistClearPending
        || pendingWatchlistRemovalUrls.has(detailUrl)
      ) {
        return null;
      }

      const existing = findWatchlistItem(watchlist.value, detailUrl);
      if (existing) {
        await apiRequest(`/api/watchlist/${encodeURIComponent(existing.id)}`, { method: "DELETE" });
        return { removed: true as const };
      }

      const data = await apiRequest<{ item?: unknown }>("/api/watchlist", {
        method: "PUT",
        body: {
          detailUrl,
          dramaName,
          cover: String(candidateInput.cover || "").trim(),
          remark: String(candidateInput.remark || "").trim(),
          meta: String(candidateInput.meta || "").trim(),
          actors: String(candidateInput.actors || "").trim(),
        },
      });
      if (!data.item) {
        throw new Error("待看响应缺少条目");
      }
      return { removed: false as const, item: data.item };
    });

    if (!result || token.value !== sessionToken || authSessionSerial.value !== sessionSerial) {
      return;
    }

    watchlistLoadSerial += 1;
    if (result.removed) {
      watchlist.value = watchlist.value.filter((current) => current.detailUrl !== detailUrl);
    } else if (result.item) {
      watchlist.value = mergeWatchlistItem(watchlist.value, result.item);
    }
    const msg = result.removed ? "已移出待看" : "已加入待看";
    onStatus?.(msg, "ok");
    showToast(msg, "ok", { durationMs: 1800 });
  } catch (error) {
    if (token.value === sessionToken && authSessionSerial.value === sessionSerial) {
      const msg = error instanceof Error ? error.message : "待看操作失败";
      onStatus?.(msg, "warn");
      showToast(msg, "warn");
    }
  } finally {
    const cleaned = new Set(togglingWatchlistUrls.value);
    cleaned.delete(detailUrl);
    togglingWatchlistUrls.value = cleaned;
  }
}

export async function removeWatchlistItem(item: WatchlistItem): Promise<void> {
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  const removalId = ++watchlistRemovalSerial;
  watchlistLoadSerial += 1;
  pendingWatchlistRemovalUrls.set(item.detailUrl, removalId);
  watchlistBusyId.value = item.id;

  try {
    const completed = await enqueueWatchlistMutation(async () => {
      if (token.value !== sessionToken || authSessionSerial.value !== sessionSerial) {
        return false;
      }
      await apiRequest(`/api/watchlist/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      return true;
    });

    if (!completed || token.value !== sessionToken || authSessionSerial.value !== sessionSerial) {
      return;
    }

    watchlistLoadSerial += 1;
    watchlist.value = watchlist.value.filter((current) => current.id !== item.id);
    watchlistMessage.value = watchlist.value.length > 0
      ? { text: `${watchlist.value.length} 部待看`, tone: "ok" }
      : { text: "从搜索结果加入，想看时随时打开", tone: "" };
    showToast(`已移出 ${item.dramaName}`, "ok", { durationMs: 2000 });
  } catch (error) {
    if (token.value === sessionToken && authSessionSerial.value === sessionSerial) {
      watchlistMessage.value = {
        text: error instanceof Error ? error.message : "移除失败",
        tone: "warn",
      };
    }
  } finally {
    if (pendingWatchlistRemovalUrls.get(item.detailUrl) === removalId) {
      pendingWatchlistRemovalUrls.delete(item.detailUrl);
    }
    if (watchlistBusyId.value === item.id) {
      watchlistBusyId.value = "";
    }
  }
}

export async function clearWatchlist(): Promise<void> {
  const confirmed = await confirmAction({
    title: "清空待看清单",
    message: "确定清空所有设备同步的待看清单吗？",
    confirmLabel: "确定清空",
    danger: true,
  });
  if (!confirmed) {
    return;
  }

  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  watchlistLoadSerial += 1;
  const clearGen = ++watchlistClearGeneration;
  watchlistClearPending = true;
  watchlistBusyId.value = "__all__";

  try {
    const completed = await enqueueWatchlistMutation(async () => {
      if (token.value !== sessionToken || authSessionSerial.value !== sessionSerial) {
        return false;
      }
      await apiRequest("/api/watchlist", { method: "DELETE" });
      return true;
    });

    if (!completed || token.value !== sessionToken || authSessionSerial.value !== sessionSerial) {
      return;
    }
    watchlistLoadSerial += 1;
    watchlist.value = [];
    watchlistMessage.value = { text: "从搜索结果加入，想看时随时打开", tone: "" };
    showToast("待看清单已清空", "ok");
  } catch (error) {
    if (token.value === sessionToken && authSessionSerial.value === sessionSerial) {
      watchlistMessage.value = {
        text: error instanceof Error ? error.message : "清空失败",
        tone: "warn",
      };
    }
  } finally {
    if (watchlistClearGeneration === clearGen) {
      watchlistClearPending = false;
    }
    watchlistBusyId.value = "";
  }
}

export async function removeRecentPlay(item: RecentPlayItem): Promise<void> {
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  const removalId = ++recentRemovalSerial;
  recentLoadSerial += 1;
  pendingRecentRemovalUrls.set(item.detailUrl, removalId);
  suppressedPlaybackUrls.add(item.detailUrl);
  recentBusyId.value = item.id;

  try {
    const completed = await enqueueRecentMutation(async () => {
      if (token.value !== sessionToken || authSessionSerial.value !== sessionSerial) {
        return false;
      }
      await apiRequest(`/api/recent-plays/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      return true;
    });

    if (!completed || token.value !== sessionToken || authSessionSerial.value !== sessionSerial) {
      return;
    }

    recentLoadSerial += 1;
    recentPlays.value = recentPlays.value.filter((current) => current.id !== item.id);
    recentMessage.value = recentPlays.value.length > 0
      ? { text: `${recentPlays.value.length} 条已同步`, tone: "ok" }
      : { text: "播放任意一集后会出现在这里", tone: "" };
    showToast(`已移除 ${item.dramaName} 的播放记录`, "ok", { durationMs: 2000 });
  } catch (error) {
    if (token.value === sessionToken && authSessionSerial.value === sessionSerial) {
      recentMessage.value = {
        text: error instanceof Error ? error.message : "删除失败",
        tone: "warn",
      };
    }
  } finally {
    if (pendingRecentRemovalUrls.get(item.detailUrl) === removalId) {
      pendingRecentRemovalUrls.delete(item.detailUrl);
    }
    if (recentBusyId.value === item.id) {
      recentBusyId.value = "";
    }
  }
}

export async function clearRecentPlays(): Promise<void> {
  const confirmed = await confirmAction({
    title: "清空最近播放",
    message: "确定清空所有设备同步的最近播放记录吗？",
    confirmLabel: "确定清空",
    danger: true,
  });
  if (!confirmed) {
    return;
  }

  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  recentLoadSerial += 1;
  const clearGen = ++recentClearGeneration;
  recentClearPending = true;
  recentBusyId.value = "__all__";

  try {
    const completed = await enqueueRecentMutation(async () => {
      if (token.value !== sessionToken || authSessionSerial.value !== sessionSerial) {
        return false;
      }
      await apiRequest("/api/recent-plays", { method: "DELETE" });
      return true;
    });

    if (!completed || token.value !== sessionToken || authSessionSerial.value !== sessionSerial) {
      return;
    }
    recentLoadSerial += 1;
    recentPlays.value = [];
    recentMessage.value = { text: "播放任意一集后会出现在这里", tone: "" };
    showToast("最近播放已清空", "ok");
  } catch (error) {
    if (token.value === sessionToken && authSessionSerial.value === sessionSerial) {
      recentMessage.value = {
        text: error instanceof Error ? error.message : "清空失败",
        tone: "warn",
      };
    }
  } finally {
    if (recentClearGeneration === clearGen) {
      recentClearPending = false;
    }
    recentBusyId.value = "";
  }
}

export function resetLibrary(): void {
  librarySheetOpen.value = false;
  recentPlays.value = [];
  watchlist.value = [];
  activeLibraryTab.value = "recent";
  libraryTabSelectedByUser = false;
  recentLibraryLoadSettled = false;
  watchlistLibraryLoadSettled = false;
  initialLibraryTabResolved = false;
  recentClearGeneration += 1;
  recentClearPending = false;
  watchlistClearGeneration += 1;
  watchlistClearPending = false;
  pendingRecentRemovalUrls.clear();
  pendingWatchlistRemovalUrls.clear();
  suppressedPlaybackUrls.clear();
  recentLoadSerial += 1;
  watchlistLoadSerial += 1;
  recentBusyId.value = "";
  watchlistBusyId.value = "";
  togglingWatchlistUrls.value = new Set();
  recentLoading.value = false;
  watchlistLoading.value = false;
  recentError.value = false;
  watchlistError.value = false;
  recentMessage.value = { text: "", tone: "" };
  watchlistMessage.value = { text: "", tone: "" };
}
