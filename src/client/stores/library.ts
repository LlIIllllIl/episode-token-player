import { computed, signal } from "@preact/signals";
import { apiRequest, authSessionSerial, registerSessionReset, token } from "./session";
import { confirmAction, showToast } from "./ui";
import type { RecentPlayItem, StatusTone, WatchlistItem } from "../types";

export type LibraryTab = "recent" | "watchlist" | "saved-feed" | "journal";

export const recentPlays = signal<RecentPlayItem[]>([]);
export const watchlist = signal<WatchlistItem[]>([]);
export const activeLibraryTab = signal<LibraryTab>("recent");
export const recentLoading = signal<boolean>(false);
export const watchlistLoading = signal<boolean>(false);
export const recentMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const watchlistMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const recentBusyId = signal<string>("");
export const watchlistBusyId = signal<string>("");
export const togglingWatchlistUrls = signal<Set<string>>(new Set());

export const libraryTotalCount = computed(() => recentPlays.value.length + watchlist.value.length);

function createSerialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
}

const enqueueRecentMutation = createSerialQueue();
const enqueueWatchlistMutation = createSerialQueue();

let recentLoadSerial = 0;
let watchlistLoadSerial = 0;
let recentClearGeneration = 0;
let recentClearPending = false;
const pendingRecentRemovalUrls = new Set<string>();
const suppressedPlaybackUrls = new Set<string>();

function isCurrentSession(sessionToken: string, serial: number): boolean {
  return token.value === sessionToken && authSessionSerial.value === serial;
}

function finiteNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

export function normalizeRecentPlay(raw: unknown): RecentPlayItem | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const source = raw as Record<string, unknown>;
  const detailUrl = String(source.detailUrl || "").trim();
  const dramaName = String(source.dramaName || "").trim();
  if (!detailUrl || !dramaName) {
    return null;
  }
  return {
    id: String(source.id || detailUrl),
    detailUrl,
    dramaName,
    sourceId: String(source.sourceId || ""),
    episodeIndex: finiteNumber(source.episodeIndex),
    episodeNumber: finiteNumber(source.episodeNumber),
    episodeTitle: String(source.episodeTitle || ""),
    cover: String(source.cover || ""),
    progressSeconds: finiteNumber(source.progressSeconds),
    durationSeconds: finiteNumber(source.durationSeconds),
    updatedAt: finiteNumber(source.updatedAt),
  };
}

export function normalizeWatchlistItem(raw: unknown): WatchlistItem | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const source = raw as Record<string, unknown>;
  const detailUrl = String(source.detailUrl || "").trim();
  const dramaName = String(source.dramaName || "").trim();
  if (!detailUrl || !dramaName) {
    return null;
  }
  return {
    id: String(source.id || detailUrl),
    detailUrl,
    dramaName,
    cover: String(source.cover || ""),
    remark: String(source.remark || ""),
    meta: String(source.meta || ""),
    actors: String(source.actors || ""),
    createdAt: finiteNumber(source.createdAt),
    updatedAt: finiteNumber(source.updatedAt),
  };
}

export function mergeRecentPlay(items: RecentPlayItem[], item: RecentPlayItem): RecentPlayItem[] {
  const next = items.filter((current) => current.detailUrl !== item.detailUrl && current.id !== item.id);
  next.unshift(item);
  return next.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 60);
}

export function isWatchlisted(detailUrl?: string): boolean {
  return Boolean(detailUrl && watchlist.value.some((item) => item.detailUrl === detailUrl));
}

export function isWatchlistToggling(detailUrl?: string): boolean {
  return Boolean(detailUrl && togglingWatchlistUrls.value.has(detailUrl));
}

export function setActiveLibraryTab(tab: LibraryTab): void {
  activeLibraryTab.value = tab;
}

/**
 * 播放器写入最近播放前必须检查：清除/删除进行中的 URL 与旧
 * clearGeneration 都不能再复活已移除的记录。
 */
export function getRecentClearGeneration(): number {
  return recentClearGeneration;
}

export function isRecentWriteBlocked(detailUrl: string, generation?: number): boolean {
  return recentClearPending
    || pendingRecentRemovalUrls.has(detailUrl)
    || (generation !== undefined && generation !== recentClearGeneration);
}

export function isPlaybackSuppressedForUrl(detailUrl: string): boolean {
  return Boolean(detailUrl && suppressedPlaybackUrls.has(detailUrl));
}

export function clearPlaybackSuppression(detailUrl?: string): void {
  if (!detailUrl) {
    return;
  }
  suppressedPlaybackUrls.delete(detailUrl);
  pendingRecentRemovalUrls.delete(detailUrl);
}

export async function loadRecentPlays({ loading = recentPlays.value.length === 0 } = {}): Promise<void> {
  const serial = ++recentLoadSerial;
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  if (!sessionToken) {
    return;
  }
  if (loading) {
    recentLoading.value = true;
  }
  try {
    const data = await apiRequest<{ items?: unknown[] }>("/api/recent-plays");
    if (serial !== recentLoadSerial || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    recentPlays.value = (data.items || [])
      .map(normalizeRecentPlay)
      .filter((item): item is RecentPlayItem => Boolean(item));
    recentMessage.value = recentPlays.value.length > 0
      ? { text: `${recentPlays.value.length} 条已同步`, tone: "ok" }
      : { text: "播放任意一集后会出现在这里", tone: "" };
  } catch (error) {
    if (serial !== recentLoadSerial || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    recentMessage.value = {
      text: error instanceof Error ? error.message : "最近播放暂时没同步上",
      tone: "warn",
    };
  } finally {
    if (serial === recentLoadSerial) {
      recentLoading.value = false;
    }
  }
}

export async function loadWatchlist({ loading = watchlist.value.length === 0 } = {}): Promise<void> {
  const serial = ++watchlistLoadSerial;
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  if (!sessionToken) {
    return;
  }
  if (loading) {
    watchlistLoading.value = true;
  }
  try {
    const data = await apiRequest<{ items?: unknown[] }>("/api/watchlist");
    if (serial !== watchlistLoadSerial || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    watchlist.value = (data.items || [])
      .map(normalizeWatchlistItem)
      .filter((item): item is WatchlistItem => Boolean(item));
    watchlistMessage.value = watchlist.value.length > 0
      ? { text: `${watchlist.value.length} 部待看`, tone: "ok" }
      : { text: "从搜索结果加入，想看时随时打开", tone: "" };
  } catch (error) {
    if (serial !== watchlistLoadSerial || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    watchlistMessage.value = {
      text: error instanceof Error ? error.message : "待看清单暂时没同步上",
      tone: "warn",
    };
  } finally {
    if (serial === watchlistLoadSerial) {
      watchlistLoading.value = false;
    }
  }
}

export async function saveRecentPlay(input: {
  detailUrl: string;
  dramaName: string;
  sourceId: string;
  episodeIndex: number;
  episodeNumber: number;
  episodeTitle: string;
  cover?: string;
  progressSeconds: number;
  durationSeconds: number;
  keepalive?: boolean;
  clearGeneration?: number;
}): Promise<RecentPlayItem | null> {
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  if (!sessionToken) {
    return null;
  }
  return enqueueRecentMutation(async () => {
    if (!isCurrentSession(sessionToken, sessionSerial)
      || isRecentWriteBlocked(input.detailUrl, input.clearGeneration)) {
      return null;
    }
    const data = await apiRequest<{ item?: unknown }>("/api/recent-plays", {
      method: "PUT",
      body: {
        detailUrl: input.detailUrl,
        dramaName: input.dramaName,
        sourceId: input.sourceId,
        episodeIndex: input.episodeIndex,
        episodeNumber: input.episodeNumber,
        episodeTitle: input.episodeTitle,
        cover: String(input.cover || ""),
        progressSeconds: Math.max(0, Math.round(input.progressSeconds)),
        durationSeconds: Math.max(0, Math.round(input.durationSeconds)),
      },
      keepalive: input.keepalive,
    });
    const item = normalizeRecentPlay(data.item);
    if (item && isCurrentSession(sessionToken, sessionSerial)) {
      recentLoadSerial += 1;
      recentPlays.value = mergeRecentPlay(recentPlays.value, item);
    }
    return item;
  });
}

export async function toggleWatchlist(candidate: {
  detailUrl?: string;
  dramaName?: string;
  cover?: string;
  remark?: string;
  meta?: string;
  actors?: string;
}): Promise<void> {
  const detailUrl = String(candidate.detailUrl || "").trim();
  const dramaName = String(candidate.dramaName || "").trim();
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  if (!detailUrl || !dramaName || !sessionToken) {
    return;
  }

  const busy = new Set(togglingWatchlistUrls.value);
  busy.add(detailUrl);
  togglingWatchlistUrls.value = busy;

  try {
    const result = await enqueueWatchlistMutation(async () => {
      if (!isCurrentSession(sessionToken, sessionSerial)) {
        return null;
      }
      const existing = watchlist.value.find((item) => item.detailUrl === detailUrl);
      if (existing) {
        await apiRequest(`/api/watchlist/${encodeURIComponent(existing.id)}`, { method: "DELETE" });
        return { removed: true as const };
      }
      const data = await apiRequest<{ item?: unknown }>("/api/watchlist", {
        method: "PUT",
        body: {
          detailUrl,
          dramaName,
          cover: String(candidate.cover || ""),
          remark: String(candidate.remark || ""),
          meta: String(candidate.meta || ""),
          actors: String(candidate.actors || ""),
        },
      });
      const item = normalizeWatchlistItem(data.item);
      return item ? { removed: false as const, item } : null;
    });

    if (!result || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    watchlistLoadSerial += 1;
    if (result.removed) {
      watchlist.value = watchlist.value.filter((item) => item.detailUrl !== detailUrl);
    } else if (result.item) {
      watchlist.value = [
        result.item,
        ...watchlist.value.filter((item) => item.detailUrl !== detailUrl),
      ];
    }
    const message = result.removed ? "已移出待看" : "已加入待看";
    showToast(message, "ok", { durationMs: 1800 });
  } catch (error) {
    if (isCurrentSession(sessionToken, sessionSerial)) {
      showToast(error instanceof Error ? error.message : "待看操作失败", "warn");
    }
  } finally {
    const next = new Set(togglingWatchlistUrls.value);
    next.delete(detailUrl);
    togglingWatchlistUrls.value = next;
  }
}

export async function removeWatchlistItem(item: WatchlistItem): Promise<void> {
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  watchlistBusyId.value = item.id;
  try {
    const done = await enqueueWatchlistMutation(async () => {
      if (!isCurrentSession(sessionToken, sessionSerial)) {
        return false;
      }
      await apiRequest(`/api/watchlist/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      return true;
    });
    if (!done || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    watchlistLoadSerial += 1;
    watchlist.value = watchlist.value.filter((current) => current.id !== item.id);
    showToast(`已移出 ${item.dramaName}`, "ok", { durationMs: 2000 });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "移除失败", "warn");
  } finally {
    watchlistBusyId.value = "";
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
  watchlistBusyId.value = "__all__";
  try {
    const done = await enqueueWatchlistMutation(async () => {
      if (!isCurrentSession(sessionToken, sessionSerial)) {
        return false;
      }
      await apiRequest("/api/watchlist", { method: "DELETE" });
      return true;
    });
    if (!done || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    watchlistLoadSerial += 1;
    watchlist.value = [];
    showToast("待看清单已清空", "ok");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "清空失败", "warn");
  } finally {
    watchlistBusyId.value = "";
  }
}

export async function removeRecentPlay(item: RecentPlayItem): Promise<void> {
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  recentBusyId.value = item.id;
  pendingRecentRemovalUrls.add(item.detailUrl);
  try {
    const done = await enqueueRecentMutation(async () => {
      if (!isCurrentSession(sessionToken, sessionSerial)) {
        return false;
      }
      await apiRequest(`/api/recent-plays/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      return true;
    });
    if (!done || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    recentLoadSerial += 1;
    suppressedPlaybackUrls.add(item.detailUrl);
    recentPlays.value = recentPlays.value.filter((current) => current.id !== item.id);
    showToast(`已移除 ${item.dramaName} 的播放记录`, "ok", { durationMs: 2000 });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "删除失败", "warn");
  } finally {
    pendingRecentRemovalUrls.delete(item.detailUrl);
    recentBusyId.value = "";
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
  const clearTargets = recentPlays.value.map((item) => item.detailUrl);
  recentBusyId.value = "__all__";
  recentClearPending = true;
  try {
    const done = await enqueueRecentMutation(async () => {
      if (!isCurrentSession(sessionToken, sessionSerial)) {
        return false;
      }
      await apiRequest("/api/recent-plays", { method: "DELETE" });
      return true;
    });
    if (!done || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    recentClearGeneration += 1;
    for (const detailUrl of clearTargets) {
      suppressedPlaybackUrls.add(detailUrl);
    }
    recentLoadSerial += 1;
    recentPlays.value = [];
    showToast("最近播放已清空", "ok");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "清空失败", "warn");
  } finally {
    recentClearPending = false;
    recentBusyId.value = "";
  }
}

export function resetLibrary(): void {
  recentPlays.value = [];
  watchlist.value = [];
  activeLibraryTab.value = "recent";
  recentLoading.value = false;
  watchlistLoading.value = false;
  recentMessage.value = { text: "", tone: "" };
  watchlistMessage.value = { text: "", tone: "" };
  recentBusyId.value = "";
  watchlistBusyId.value = "";
  togglingWatchlistUrls.value = new Set();
  recentLoadSerial += 1;
  watchlistLoadSerial += 1;
  recentClearGeneration += 1;
  recentClearPending = false;
  pendingRecentRemovalUrls.clear();
  suppressedPlaybackUrls.clear();
}

registerSessionReset(resetLibrary);
