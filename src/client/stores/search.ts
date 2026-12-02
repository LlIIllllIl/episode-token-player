import { signal } from "@preact/signals";
import type { PaginationData, SearchResultItem, StatusTone } from "../types";
import { apiRequest } from "./api";
import { triggerSearchEasterEgg } from "./fan";

export const SEARCH_HISTORY_KEY = "etp-search-history-v1";
export const MAX_SEARCH_HISTORY = 8;

type SearchHistoryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function getSearchHistoryStorage(): SearchHistoryStorage | null {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function normalizeSearchHistory(input: unknown): string[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const rawItem of input) {
    if (typeof rawItem !== "string") {
      continue;
    }
    const item = rawItem.trim();
    if (!item || seen.has(item)) {
      continue;
    }
    seen.add(item);
    normalized.push(item);
    if (normalized.length >= MAX_SEARCH_HISTORY) {
      break;
    }
  }

  return normalized;
}

export function readSearchHistory(): string[] {
  try {
    const raw = getSearchHistoryStorage()?.getItem(SEARCH_HISTORY_KEY);
    if (!raw) {
      return [];
    }
    return normalizeSearchHistory(JSON.parse(raw));
  } catch {
    return [];
  }
}

function persistSearchHistory(history: string[]): void {
  try {
    getSearchHistoryStorage()?.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
  } catch {
    // 存储不可用时仍保留本次会话历史，不影响搜索。
  }
}

export const searchHistory = signal<string[]>(readSearchHistory());

export function writeSearchHistory(input: unknown): string[] {
  const history = normalizeSearchHistory(input);
  searchHistory.value = history;
  persistSearchHistory(history);
  return history;
}

export function addSearchHistory(rawKeyword: unknown): void {
  if (typeof rawKeyword !== "string") {
    return;
  }
  const keyword = rawKeyword.trim();
  if (!keyword) {
    return;
  }
  writeSearchHistory([keyword, ...searchHistory.value]);
}

export function removeSearchHistory(rawKeyword: unknown): void {
  if (typeof rawKeyword !== "string") {
    return;
  }
  const keyword = rawKeyword.trim();
  if (!keyword) {
    return;
  }
  writeSearchHistory(searchHistory.value.filter((item) => item !== keyword));
}

export function clearSearchHistory(): void {
  searchHistory.value = [];
  try {
    getSearchHistoryStorage()?.removeItem(SEARCH_HISTORY_KEY);
  } catch {
    // 删除被拒绝时尝试写空数组；写入失败也静默降级。
    persistSearchHistory([]);
  }
}

export const searchKeyword = signal<string>("");
export const searchResults = signal<SearchResultItem[]>([]);
export const searchPagination = signal<PaginationData>({});
export const searchHasSearched = signal<boolean>(false);
export const searchLoading = signal<boolean>(false);
export const searchPagingBusy = signal<boolean>(false);
export const searchMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const selectedResultDetailUrl = signal<string>("");

let searchController: AbortController | null = null;
let activeSearchKey = "";

export function setSearchStatus(text: string, tone: StatusTone = ""): void {
  searchMessage.value = { text, tone };
}

export function clearSearchResults(): void {
  searchController?.abort();
  searchController = null;
  activeSearchKey = "";
  searchKeyword.value = "";
  searchResults.value = [];
  searchPagination.value = {};
  searchHasSearched.value = false;
  searchLoading.value = false;
  searchPagingBusy.value = false;
  selectedResultDetailUrl.value = "";
  searchMessage.value = { text: "", tone: "" };
}

export async function searchDrama(options: { keyword?: string; page?: number; url?: string } = {}): Promise<void> {
  const keyword = String(options.keyword ?? searchKeyword.value).trim();
  const page = Number.isSafeInteger(options.page) && Number(options.page) > 0 ? Number(options.page) : 1;
  const pageUrl = String(options.url || "");
  const requestKey = `${keyword}\n${pageUrl}`;
  const isPageChange = Boolean(pageUrl);

  if (!keyword) {
    setSearchStatus("请输入片名或演员", "warn");
    return;
  }

  if (searchController && activeSearchKey === requestKey) {
    return;
  }

  if (!isPageChange) {
    triggerSearchEasterEgg(keyword);
  }
  addSearchHistory(keyword);
  searchKeyword.value = keyword;

  searchMessage.value = {
    text: isPageChange ? `正在加载第 ${page} 页…` : "正在搜索…",
    tone: "",
  };
  if (isPageChange) {
    searchPagingBusy.value = true;
  } else {
    searchLoading.value = true;
    searchHasSearched.value = true;
  }

  searchController?.abort();
  const controller = new AbortController();
  searchController = controller;
  activeSearchKey = requestKey;

  try {
    const params = new URLSearchParams({ wd: keyword });
    if (pageUrl) {
      params.set("page", String(page));
      params.set("pageUrl", pageUrl);
    }
    const data = await apiRequest<{ results?: SearchResultItem[]; pagination?: PaginationData }>(
      `/api/search?${params.toString()}`,
      { signal: controller.signal },
    );

    const results = Array.isArray(data.results) ? data.results : [];
    const pagination = data.pagination || {};
    searchResults.value = results;
    searchPagination.value = pagination;
    searchHasSearched.value = true;

    if (!results.length) {
      setSearchStatus("未找到相关影片，换个关键词试试", "warn");
      return;
    }

    const currentPage = Number(pagination.currentPage || 1);
    const totalPages = Number(pagination.totalPages || currentPage);
    const pageText = totalPages > 1 ? ` · 第 ${currentPage}/${totalPages} 页` : "";
    setSearchStatus(`本页找到 ${results.length} 个结果${pageText}`, "ok");
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return;
    }
    const msg = error instanceof Error ? error.message : "搜索失败";
    if (!isPageChange) {
      searchResults.value = [];
      searchPagination.value = {};
      searchHasSearched.value = false;
    }
    setSearchStatus(msg, "warn");
  } finally {
    if (searchController === controller) {
      searchController = null;
      activeSearchKey = "";
      searchLoading.value = false;
      searchPagingBusy.value = false;
    }
  }
}
