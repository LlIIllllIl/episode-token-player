import { computed, effect, signal } from "@preact/signals";
import { resetFeedMediaPreloadCache } from "../services/feedMediaPreload";
import { readJson, STORAGE_KEYS, writeJson } from "../services/storage";
import { openChatSheet } from "./chat";
import { activeIdolId, findIdol } from "./idols";
import { toggleSavedFeedPost, unlockBadge } from "./journal";
import { route } from "./router";
import { apiRequest, registerSessionReset } from "./session";
import { showToast } from "./ui";
import type {
  ChatMode,
  FeedPage,
  FeedPlatform,
  FeedSourceFormat,
  FeedViewMode,
  IdolFeedPost,
  IdolFeedSource,
  StatusTone,
} from "../types";

export const MAX_FEED_LIKES = 500;

function readViewMode(): FeedViewMode {
  const raw = readJson<string>(STORAGE_KEYS.feedView, "timeline");
  return raw === "lookbook" ? "lookbook" : "timeline";
}

function readLikedIds(): Set<string> {
  const raw = readJson<unknown>(STORAGE_KEYS.likedFeed, []);
  if (!Array.isArray(raw)) {
    return new Set();
  }
  return new Set(
    raw
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .slice(0, MAX_FEED_LIKES),
  );
}

export const feedViewMode = signal<FeedViewMode>(readViewMode());
export const feedPlatform = signal<FeedPlatform | "all">("all");
export const feedKeywordQuery = signal("");
export const feedPosts = signal<IdolFeedPost[]>([]);
export const feedLoading = signal(false);
export const feedLoadingMore = signal(false);
export const feedLoaded = signal(false);
export const feedNextCursor = signal<string | null>(null);
export const feedTotalStored = signal(0);
export const feedMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const feedSources = signal<IdolFeedSource[]>([]);
export const feedSourcesLoading = signal(false);
export const feedSourcesLoaded = signal(false);
export const feedSourcesError = signal("");
export const likedFeedIds = signal<Set<string>>(readLikedIds());
// 时间轴内联视频单实例互斥：任意时刻最多只有一个 YouTube / B站 iframe 驻留。
export const activeFeedVideoKey = signal<string | null>(null);

export function setActiveFeedVideo(key: string | null): void {
  const next = key ? String(key) : null;
  if (activeFeedVideoKey.value !== next) {
    activeFeedVideoKey.value = next;
  }
}

let feedRequestSerial = 0;
let sourceRequestSerial = 0;
let feedAbortController: AbortController | null = null;
let sourceAbortController: AbortController | null = null;
let lastFeedFilterKey = "";

const SINGLE_SOURCE_SYNC_TIMEOUT_MS = 90_000;
const ALL_SOURCES_SYNC_TIMEOUT_MS = 110_000;

export const feedDisplayPosts = computed<IdolFeedPost[]>(() => {
  const idol = activeIdolId.value;
  const platform = feedPlatform.value;
  const keyword = feedKeywordQuery.value.trim().toLowerCase();
  return feedPosts.value.filter((post) => {
    if (idol !== "all" && post.idolId !== idol) {
      return false;
    }
    if (platform !== "all" && post.platform !== platform) {
      return false;
    }
    if (keyword) {
      const haystack = `${post.textContent} ${post.hashtags.join(" ")} ${post.sourceName || ""} ${post.authorName} ${post.authorHandle} ${post.locationLabel}`.toLowerCase();
      if (!haystack.includes(keyword)) {
        return false;
      }
    }
    return true;
  });
});

export const feedHasMore = computed(() => Boolean(feedNextCursor.value));

export function isFeedLiked(id: string): boolean {
  return likedFeedIds.value.has(id);
}

export function feedLikeCount(post: IdolFeedPost): number | null {
  if (post.likeCount === null || post.likeCount === undefined) {
    return null;
  }
  return post.likeCount + (isFeedLiked(post.id) ? 1 : 0);
}

export function formatFeedCount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "";
  }
  if (value >= 10000) {
    return `${(value / 10000).toFixed(value >= 100000 ? 0 : 1)}w`;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1)}k`;
  }
  return String(value);
}

export function setFeedViewMode(mode: FeedViewMode): void {
  if (mode !== "timeline" && mode !== "lookbook") {
    return;
  }
  feedViewMode.value = mode;
  writeJson(STORAGE_KEYS.feedView, mode);
}

export function setFeedIdolFilter(id: string): void {
  const next = String(id || "all");
  if (activeIdolId.value === next) {
    return;
  }
  activeIdolId.value = next;
  void loadFeed();
}

export function setFeedPlatformFilter(platform: FeedPlatform | "all"): void {
  if (feedPlatform.value === platform) {
    return;
  }
  feedPlatform.value = platform;
  void loadFeed();
}

export function setFeedQuery(keyword: string): void {
  const next = String(keyword || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (feedKeywordQuery.value === next) {
    return;
  }
  feedKeywordQuery.value = next;
  void loadFeed();
}

export function toggleFeedLike(post: IdolFeedPost): boolean {
  const next = new Set(likedFeedIds.value);
  let liked = false;
  if (next.has(post.id)) {
    next.delete(post.id);
  } else {
    next.add(post.id);
    liked = true;
    while (next.size > MAX_FEED_LIKES) {
      const oldest = next.values().next().value;
      if (typeof oldest !== "string") {
        break;
      }
      next.delete(oldest);
    }
  }
  likedFeedIds.value = next;
  writeJson(STORAGE_KEYS.likedFeed, [...next]);
  return liked;
}

export function toggleFeedSaved(post: IdolFeedPost): boolean {
  return toggleSavedFeedPost(post);
}

export function openFeedChat(post: IdolFeedPost): void {
  const idol = findIdol(post.idolId);
  const personaId = idol?.aiPersonaId || "";
  const knownPersona = personaId === "sulong" || personaId === "pangbao";
  const persona = knownPersona ? personaId : "sulong";
  const mode: ChatMode = knownPersona ? "single" : "dual_theater";
  openChatSheet({
    persona,
    mode,
    feedContext: {
      idolName: idol?.name || post.authorName || post.authorHandle || "偶像",
      platform: post.platform,
      publishedAtText: new Date(post.publishedAt).toLocaleDateString("zh-CN"),
      excerpt: String(post.textContent || "").replace(/\s+/g, " ").trim().slice(0, 240),
    },
  });
  // 03 篇定义：收藏 ≥ 3 条或发给 AI 热聊即可解锁「追星手账家」。
  unlockBadge("feed-collector");
}

function buildFeedPath(cursor: string | null): string {
  const params = new URLSearchParams();
  params.set("idolId", activeIdolId.value || "all");
  params.set("platform", feedPlatform.value);
  params.set("limit", "20");
  if (feedKeywordQuery.value) {
    params.set("q", feedKeywordQuery.value);
  }
  if (cursor) {
    params.set("cursor", cursor);
  }
  return `/api/idol-feed?${params.toString()}`;
}

function currentFeedFilterKey(): string {
  return `${activeIdolId.value || "all"}|${feedPlatform.value}|${feedKeywordQuery.value}`;
}

export async function loadFeed({ reset = true } = {}): Promise<void> {
  const serial = ++feedRequestSerial;
  const filterKey = currentFeedFilterKey();
  const filterChanged = filterKey !== lastFeedFilterKey;

  if (reset) {
    feedAbortController?.abort();
  }
  const controller = new AbortController();
  feedAbortController = controller;

  if (reset) {
    feedLoading.value = true;
    // 切换筛选条件时先清空旧列表避免错位；同条件下刷新保留已有内容，超时失败不把页面刷白。
    if (filterChanged || feedPosts.value.length === 0) {
      feedLoaded.value = false;
      feedPosts.value = [];
      feedNextCursor.value = null;
    }
  } else {
    feedLoadingMore.value = true;
  }

  try {
    const page = await apiRequest<FeedPage>(buildFeedPath(reset ? null : feedNextCursor.value), {
      signal: controller.signal,
    });
    if (serial !== feedRequestSerial || controller.signal.aborted) {
      return;
    }
    const items = Array.isArray(page.items) ? page.items : [];
    if (reset) {
      feedPosts.value = items;
    } else {
      const seen = new Set(feedPosts.value.map((post) => post.id));
      feedPosts.value = [...feedPosts.value, ...items.filter((post) => !seen.has(post.id))];
    }
    lastFeedFilterKey = filterKey;
    feedNextCursor.value = page.nextCursor || null;
    feedTotalStored.value = Number(page.totalStored) || 0;
    feedLoaded.value = true;
    feedMessage.value = { text: "", tone: "" };
  } catch (error) {
    if (serial !== feedRequestSerial || controller.signal.aborted) {
      return;
    }
    feedLoaded.value = true;
    if (reset && feedPosts.value.length === 0) {
      feedNextCursor.value = null;
    }
    feedMessage.value = {
      text: error instanceof Error && error.message
        ? error.message
        : "动态源暂时离线，请稍后重试",
      tone: "warn",
    };
    if (!reset) {
      showToast("加载更多动态失败，请稍后重试", "warn");
    }
  } finally {
    if (feedAbortController === controller) {
      feedAbortController = null;
    }
    if (serial === feedRequestSerial) {
      feedLoading.value = false;
      feedLoadingMore.value = false;
    }
  }
}

export function refreshFeed(): void {
  void loadFeed();
}

export function loadMoreFeed(): void {
  if (!feedNextCursor.value || feedLoadingMore.value || feedLoading.value) {
    return;
  }
  void loadFeed({ reset: false });
}

/**
 * 动态展示名：订阅源同步的动态优先展示订阅源配置的名称，
 * 未关联订阅源的动态才回退到偶像名 / 原始作者名。
 */
export function feedPostDisplayName(post: IdolFeedPost): string {
  return String(
    post.sourceName
    || feedSources.value.find((source) => source.id === post.sourceId)?.name
    || findIdol(post.idolId)?.name
    || post.authorName
    || post.authorHandle
    || "偶像",
  );
}

export async function deleteFeedPost(id: string): Promise<boolean> {
  try {
    await apiRequest(`/api/idol-feed/items/${encodeURIComponent(id)}`, { method: "DELETE" });
    feedPosts.value = feedPosts.value.filter((post) => post.id !== id);
    showToast("已删除这条动态", "ok");
    return true;
  } catch (error) {
    showToast(error instanceof Error ? error.message : "删除动态失败", "warn");
    return false;
  }
}

export async function loadFeedSources({ force = false } = {}): Promise<void> {
  if (feedSourcesLoading.value && !force) {
    return;
  }
  sourceAbortController?.abort();
  const controller = new AbortController();
  sourceAbortController = controller;
  const serial = ++sourceRequestSerial;
  feedSourcesLoading.value = true;
  feedSourcesError.value = "";
  try {
    const data = await apiRequest<{ items: IdolFeedSource[] }>("/api/idol-feed/sources", {
      signal: controller.signal,
    });
    if (serial === sourceRequestSerial && !controller.signal.aborted) {
      feedSources.value = Array.isArray(data.items) ? data.items : [];
      feedSourcesLoaded.value = true;
      feedSourcesError.value = "";
    }
  } catch (error) {
    if (serial === sourceRequestSerial && !controller.signal.aborted) {
      const message = error instanceof Error && error.message
        ? error.message
        : "订阅源加载失败";
      // 保留已有列表：瞬时超时不再把已读出的订阅源清空，也不误判成“0 个订阅源”。
      feedSourcesError.value = message;
      showToast(message, "warn");
    }
  } finally {
    if (sourceAbortController === controller) {
      sourceAbortController = null;
    }
    if (serial === sourceRequestSerial) {
      feedSourcesLoading.value = false;
    }
  }
}

export interface FeedSourceInput {
  id?: string;
  idolId: string;
  platform: FeedPlatform;
  name: string;
  feedUrl: string;
  format: FeedSourceFormat;
  enabled: boolean;
}

export interface FeedSourceSaveResult {
  source: IdolFeedSource | null;
  error: string;
}

// 保留后端失败原因：Toast 只短暂可见，表单内联提示才是可回读的持久反馈。
export async function saveFeedSourceWithError(input: FeedSourceInput): Promise<FeedSourceSaveResult> {
  try {
    const data = await apiRequest<{ item: IdolFeedSource }>("/api/idol-feed/sources", {
      method: "PUT",
      body: input,
    });
    // 编辑已有订阅源时原地替换，避免列表顺序跳到最后一行；只有新增源才追加。
    const sourceExists = feedSources.value.some((source) => source.id === data.item.id);
    feedSources.value = sourceExists
      ? feedSources.value.map((source) => (source.id === data.item.id ? data.item : source))
      : [...feedSources.value, data.item];
    // 订阅源改名后立即刷新已加载动态的展示名，无需等下一次整页拉取。
    feedPosts.value = feedPosts.value.map((post) => (
      post.sourceId === data.item.id ? { ...post, sourceName: data.item.name } : post
    ));
    showToast(input.id ? "订阅源已更新" : "订阅源已添加", "ok");
    return { source: data.item, error: "" };
  } catch (error) {
    const message = error instanceof Error && error.message
      ? error.message
      : "保存订阅源失败";
    showToast(message, "warn");
    return { source: null, error: message };
  }
}

export async function saveFeedSource(input: FeedSourceInput): Promise<IdolFeedSource | null> {
  const result = await saveFeedSourceWithError(input);
  return result.source;
}

export async function removeFeedSource(id: string): Promise<boolean> {
  try {
    const data = await apiRequest<{ removedPosts?: number }>(
      `/api/idol-feed/sources/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
    feedSources.value = feedSources.value.filter((source) => source.id !== id);
    const removedPosts = Number(data?.removedPosts) || 0;
    showToast(
      removedPosts > 0
        ? `订阅源已删除，同时清理 ${removedPosts} 条动态`
        : "订阅源已删除",
      "ok",
    );
    // 后端已级联删除动态，刷新时间线避免残留已删内容。
    await loadFeed();
    return true;
  } catch (error) {
    showToast(error instanceof Error ? error.message : "删除订阅源失败", "warn");
    return false;
  }
}

export async function syncFeedSources(sourceId?: string): Promise<boolean> {
  try {
    const data = await apiRequest<{
      results?: Array<{
        sourceId: string;
        status: string;
        fetched: number;
        upserted: number;
        updated?: number;
        skipped?: number;
        duplicates?: number;
        filteredOld?: number;
        error?: string;
      }>;
    }>("/api/idol-feed/sync", {
      method: "POST",
      // 传 sourceId 时只同步该源；不传时后端同步全部启用源，需要高于通用 20s 的超时预算。
      body: sourceId ? { sourceId } : {},
      timeoutMs: sourceId ? SINGLE_SOURCE_SYNC_TIMEOUT_MS : ALL_SOURCES_SYNC_TIMEOUT_MS,
    });
    const results = Array.isArray(data.results) ? data.results : [];
    const fetched = results.reduce((sum, item) => sum + (Number(item.fetched) || 0), 0);
    const upserted = results.reduce((sum, item) => sum + (Number(item.upserted) || 0), 0);
    const updated = results.reduce((sum, item) => sum + (Number(item.updated) || 0), 0);
    const skipped = results.reduce((sum, item) => sum + (Number(item.skipped) || 0), 0);
    const failed = results.find((item) => item.status === "error");
    if (failed) {
      // 错误优先：直接展示后端给出的可读原因，避免只报“同步完成”。
      showToast(
        failed.error ? `同步失败：${failed.error}` : "同步失败，请稍后重试",
        "warn",
      );
    } else {
      const updatedPart = updated > 0 ? `，刷新 ${updated} 条` : "";
      const skippedPart = skipped > 0 ? `，跳过 ${skipped} 条` : "";
      showToast(
        results.length > 0
          ? `同步完成：拉取 ${fetched} 条，新增 ${upserted} 条${updatedPart}${skippedPart}`
          : "没有启用的订阅源",
        fetched === 0 ? "warn" : "ok",
      );
    }
    await Promise.all([loadFeedSources({ force: true }), loadFeed()]);
    return !failed;
  } catch (error) {
    showToast(error instanceof Error ? error.message : "同步订阅源失败", "warn");
    return false;
  }
}

export function resetFeed(): void {
  feedAbortController?.abort();
  feedAbortController = null;
  sourceAbortController?.abort();
  sourceAbortController = null;
  lastFeedFilterKey = "";
  feedRequestSerial += 1;
  sourceRequestSerial += 1;
  feedPosts.value = [];
  feedLoaded.value = false;
  feedLoading.value = false;
  feedLoadingMore.value = false;
  feedNextCursor.value = null;
  feedTotalStored.value = 0;
  feedMessage.value = { text: "", tone: "" };
  feedSources.value = [];
  feedSourcesLoading.value = false;
  feedSourcesLoaded.value = false;
  feedSourcesError.value = "";
  activeIdolId.value = "all";
  feedPlatform.value = "all";
  feedKeywordQuery.value = "";
  likedFeedIds.value = readLikedIds();
  activeFeedVideoKey.value = null;
  resetFeedMediaPreloadCache();
}

registerSessionReset(resetFeed);

// 离开动态流路由时立刻收起内联播放器，避免 iframe 在后台继续解码。
effect(() => {
  if (route.value !== "feed") {
    setActiveFeedVideo(null);
  }
});
