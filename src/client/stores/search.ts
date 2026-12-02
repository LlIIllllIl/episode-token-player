import { computed, signal } from "@preact/signals";
import { effectsEnabled, quietMode } from "./era";
import { noteSearchEasterEgg } from "./journal";
import { apiRequest, authSessionSerial, registerSessionReset, token } from "./session";
import { dispatchBurst, showToast } from "./ui";
import { readJson, STORAGE_KEYS, writeJson } from "../services/storage";
import type { PaginationData, PaginationTarget, SearchResultItem, StatusTone } from "../types";

export const MAX_SEARCH_HISTORY = 8;

function normalizeKeyword(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, 100)
    : "";
}

function normalizeHistory(input: unknown): string[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const history: string[] = [];
  for (const entry of input) {
    const keyword = normalizeKeyword(entry);
    if (!keyword || seen.has(keyword)) {
      continue;
    }
    seen.add(keyword);
    history.push(keyword);
    if (history.length >= MAX_SEARCH_HISTORY) {
      break;
    }
  }
  return history;
}

export const searchHistory = signal<string[]>(
  normalizeHistory(readJson<unknown>(STORAGE_KEYS.searchHistory, [])),
);
export const searchKeyword = signal<string>("");
export const activeSearchQuery = signal<string>("");
export const searchResults = signal<SearchResultItem[]>([]);
export const searchPagination = signal<PaginationData>({});
export const searchHasSearched = signal<boolean>(false);
export const searchLoading = signal<boolean>(false);
export const searchPagingBusy = signal<boolean>(false);
export const searchMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const selectedResultDetailUrl = signal<string>("");

export const searchBusy = computed(() => searchLoading.value || searchPagingBusy.value);
export const searchViewActive = computed(() => (
  searchHasSearched.value || searchLoading.value || searchPagingBusy.value
));
export const searchCurrentPage = computed(() => (
  Math.max(1, Number(searchPagination.value.currentPage) || 1)
));
export const searchTotalPages = computed(() => (
  Math.max(searchCurrentPage.value, Number(searchPagination.value.totalPages) || 1)
));

let searchController: AbortController | null = null;
let searchSerial = 0;

function persistHistory(history: string[]): void {
  searchHistory.value = history;
  writeJson(STORAGE_KEYS.searchHistory, history);
}

export function addSearchHistory(keyword: string): string[] {
  const value = normalizeKeyword(keyword);
  if (!value) {
    return searchHistory.value;
  }
  const next = [value, ...searchHistory.value.filter((item) => item !== value)]
    .slice(0, MAX_SEARCH_HISTORY);
  persistHistory(next);
  return next;
}

export function removeSearchHistory(keyword: string): void {
  const value = normalizeKeyword(keyword);
  if (!value) {
    return;
  }
  persistHistory(searchHistory.value.filter((item) => item !== value));
}

export function clearSearchHistory(): void {
  persistHistory([]);
}

export function setSearchStatus(text: string, tone: StatusTone = ""): void {
  searchMessage.value = { text: String(text || ""), tone };
}

export function clearSearchResults(): void {
  searchController?.abort();
  searchController = null;
  searchSerial += 1;
  searchKeyword.value = "";
  activeSearchQuery.value = "";
  searchResults.value = [];
  searchPagination.value = {};
  searchHasSearched.value = false;
  searchLoading.value = false;
  searchPagingBusy.value = false;
  searchMessage.value = { text: "", tone: "" };
  selectedResultDetailUrl.value = "";
}

function normalizeResult(raw: unknown): SearchResultItem | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const source = raw as Record<string, unknown>;
  const title = String(source.title || source.name || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const detailUrl = String(source.detailUrl || "").trim().slice(0, 1000);
  if (!title || !detailUrl) {
    return null;
  }
  const optionalText = (value: unknown, max = 240): string | undefined => {
    const text = String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
    return text || undefined;
  };
  return {
    title,
    detailUrl,
    cover: optionalText(source.cover, 2048),
    remark: optionalText(source.remark, 160),
    meta: optionalText(source.meta, 160),
    actors: optionalText(source.actors, 240),
    desc: optionalText(source.desc, 400),
    channelId: optionalText(source.channelId, 80),
    channelName: optionalText(source.channelName, 80),
    sourceName: optionalText(source.sourceName, 80),
  };
}

function normalizeTarget(raw: unknown): PaginationTarget | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const source = raw as Record<string, unknown>;
  const page = Number(source.page);
  if (!Number.isSafeInteger(page) || page < 1) {
    return null;
  }
  return {
    page,
    url: String(source.url || "").slice(0, 2048),
    current: Boolean(source.current),
  };
}

function normalizePagination(raw: unknown): PaginationData {
  if (!raw || typeof raw !== "object") {
    return {};
  }
  const source = raw as Record<string, unknown>;
  const currentPage = Number(source.currentPage);
  const totalPages = Number(source.totalPages);
  const pages = Array.isArray(source.pages)
    ? source.pages.map(normalizeTarget).filter((item): item is PaginationTarget => Boolean(item))
    : [];
  return {
    currentPage: Number.isSafeInteger(currentPage) && currentPage > 0 ? currentPage : undefined,
    totalPages: Number.isSafeInteger(totalPages) && totalPages > 0 ? totalPages : undefined,
    previous: normalizeTarget(source.previous),
    next: normalizeTarget(source.next),
    pages,
  };
}

export interface SearchDramaOptions {
  keyword?: string;
  page?: number;
  pageUrl?: string;
}

export async function searchDrama(options: SearchDramaOptions = {}): Promise<void> {
  const keyword = normalizeKeyword(options.keyword ?? searchKeyword.value);
  const requestedPage = Number(options.page);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const pageUrl = String(options.pageUrl || "").trim();
  const isPageChange = page > 1 || Boolean(pageUrl);

  if (!keyword) {
    setSearchStatus("请输入片名或演员", "warn");
    showToast("先输入想找的剧名、演员或暗号", "warn");
    return;
  }
  if (!token.value) {
    return;
  }

  searchKeyword.value = keyword;
  activeSearchQuery.value = keyword;
  searchHasSearched.value = true;

  if (!isPageChange) {
    addSearchHistory(keyword);
    const easterEgg = noteSearchEasterEgg(keyword);
    if (easterEgg && effectsEnabled.value && !quietMode.value) {
      dispatchBurst("sparkle");
    }
  }

  searchController?.abort();
  const controller = new AbortController();
  searchController = controller;
  const serial = ++searchSerial;
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;

  if (isPageChange) {
    searchPagingBusy.value = true;
    setSearchStatus(`正在加载第 ${page} 页…`);
  } else {
    searchLoading.value = true;
    searchResults.value = [];
    searchPagination.value = {};
    selectedResultDetailUrl.value = "";
    setSearchStatus("正在搜索…");
  }

  try {
    const params = new URLSearchParams({ wd: keyword, page: String(page) });
    if (pageUrl) {
      params.set("pageUrl", pageUrl);
    }
    const data = await apiRequest<{ results?: unknown[]; items?: unknown[]; pagination?: unknown }>(
      `/api/search?${params.toString()}`,
      { signal: controller.signal },
    );
    if (serial !== searchSerial
      || token.value !== sessionToken
      || authSessionSerial.value !== sessionSerial) {
      return;
    }
    const rawResults = Array.isArray(data.results)
      ? data.results
      : Array.isArray(data.items) ? data.items : [];
    const results = rawResults
      .map(normalizeResult)
      .filter((item): item is SearchResultItem => Boolean(item))
      .slice(0, 100);
    const pagination = normalizePagination(data.pagination);

    searchResults.value = results;
    searchPagination.value = pagination;
    searchMessage.value = results.length > 0
      ? {
        text: `本页找到 ${results.length} 个结果${(pagination.totalPages || 1) > 1 ? ` · 第 ${pagination.currentPage || page}/${pagination.totalPages} 页` : ""}`,
        tone: "ok",
      }
      : { text: "未找到相关影片，换个关键词试试", tone: "warn" };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return;
    }
    if (serial !== searchSerial
      || token.value !== sessionToken
      || authSessionSerial.value !== sessionSerial) {
      return;
    }
    const message = error instanceof Error ? error.message : "搜索失败";
    if (!isPageChange) {
      searchResults.value = [];
      searchPagination.value = {};
    }
    setSearchStatus(message, "warn");
  } finally {
    if (searchController === controller) {
      searchController = null;
    }
    if (serial === searchSerial) {
      searchLoading.value = false;
      searchPagingBusy.value = false;
    }
  }
}

export async function goToSearchPage(page: number, pageUrl = ""): Promise<void> {
  if (searchBusy.value) {
    return;
  }
  await searchDrama({
    keyword: activeSearchQuery.value,
    page,
    pageUrl,
  });
}

export function pageTargetFor(page: number): PaginationTarget | null {
  return searchPagination.value.pages?.find((target) => target.page === page) || null;
}

export function resetSearch(): void {
  clearSearchResults();
}

registerSessionReset(resetSearch);
