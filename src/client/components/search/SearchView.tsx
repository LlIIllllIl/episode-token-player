import { copyAddress, safeActionUrl } from "@legacy/features/context-menu.js";
import { useEffect, useRef, useState } from "preact/hooks";
import { FanMerchShelf } from "./FanMerchShelf";
import {
  isWatchlisted,
  isWatchlistToggling,
  libraryTotalCount,
  loadRecentPlays,
  loadWatchlist,
  openLibrarySheet,
  recentBusyId,
  recentLoading,
  recentMessage,
  recentPlays,
  toggleWatchlist,
  togglingWatchlistUrls,
  watchlist,
  watchlistLoading,
} from "../../stores/library";
import { selectRecentPlay, selectSearchResult } from "../../stores/player";
import {
  clearSearchHistory,
  clearSearchResults,
  removeSearchHistory,
  searchDrama,
  searchHasSearched,
  searchHistory,
  searchKeyword,
  searchLoading,
  searchMessage,
  searchPagination,
  searchPagingBusy,
  searchResults,
  selectedResultDetailUrl,
  setSearchStatus,
} from "../../stores/search";
import { showToast } from "../../stores/toast";
import { openVodSourceSheet } from "../../stores/vodSources";
import type { PaginationTarget, SearchResultItem } from "../../types";
import { ActionMenu, type ActionMenuItem } from "../primitives/ActionMenu";
import { SearchSkeletonList } from "../primitives/Skeleton";

function CoverImage({ src, alt }: { src?: string; alt: string }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [src]);

  const cleanSrc = safeActionUrl(src || "");
  const initial = String(alt || "").trim().slice(0, 1) || "影";
  if (!cleanSrc || failed) {
    return (
      <div class="result-cover is-empty">
        <span class="result-cover-initial" aria-hidden="true">{initial}</span>
        <span class="result-cover-caption">{failed ? "暂无剧照" : "暂无封面"}</span>
      </div>
    );
  }

  return (
    <div class={`result-cover${loaded ? " is-loaded" : ""}`}>
      <span class="result-cover-initial" aria-hidden="true">{initial}</span>
      <img
        ref={imgRef}
        src={cleanSrc}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function formatMediaTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function buildPageEntries(
  pages: PaginationTarget[],
  currentPage: number,
  totalPages: number,
): Array<PaginationTarget | { ellipsis: string }> {
  let filtered: PaginationTarget[];
  if (pages.length <= 7) {
    filtered = [...pages];
  } else {
    const keep = new Set<number>([1, totalPages]);
    for (let delta = -1; delta <= 1; delta += 1) {
      const candidate = currentPage + delta;
      if (candidate >= 1 && candidate <= totalPages) {
        keep.add(candidate);
      }
    }
    filtered = pages.filter((entry) => keep.has(entry.page));
  }
  const out: Array<PaginationTarget | { ellipsis: string }> = [];
  for (let i = 0; i < filtered.length; i += 1) {
    const entry = filtered[i];
    const prev = filtered[i - 1];
    if (prev && entry.page - prev.page > 1) {
      out.push({ ellipsis: `${prev.page}-${entry.page}` });
    }
    out.push(entry);
  }
  return out;
}

export function SearchView() {
  const keyword = searchKeyword.value;
  const results = searchResults.value;
  const pagination = searchPagination.value;
  const loading = searchLoading.value;
  const pagingBusy = searchPagingBusy.value;
  const message = searchMessage.value;
  const selectedUrl = selectedResultDetailUrl.value;
  const hasSearched = searchHasSearched.value;
  const history = searchHistory.value;
  const totalCount = libraryTotalCount.value;
  const recentItems = recentPlays.value.slice(0, 3);
  const recentBusy = recentBusyId.value;
  const recentStatus = recentMessage.value;
  const recentIsLoading = recentLoading.value;
  const showSearchEmptyState =
    !hasSearched && results.length === 0 && !loading;
  // Subscribe to watchlist & toggling states so buttons update immediately.
  void watchlist.value;
  void togglingWatchlistUrls.value;

  const [menuState, setMenuState] = useState<{
    open: boolean;
    x: number;
    y: number;
    item: SearchResultItem | null;
  }>({ open: false, x: 0, y: 0, item: null });

  const longPressTimerRef = useRef<number | null>(null);
  const pointerOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerOriginRef.current = null;
  };

  useEffect(() => cancelLongPress, []);

  useEffect(() => {
    if (recentItems.length === 0 && !recentIsLoading) {
      void loadRecentPlays({ loading: true });
    }
    if (watchlist.value.length === 0 && !watchlistLoading.value) {
      void loadWatchlist({ loading: true });
    }
  }, []);

  const openMenuForItem = (item: SearchResultItem, x: number, y: number) => {
    setMenuState({ open: true, x, y, item });
  };

  const handleSubmit = (event: Event) => {
    event.preventDefault();
    void searchDrama({ keyword });
  };

  const pages = pagination?.pages || [];
  const currentPage = pagination?.currentPage || 1;
  const totalPages = pagination?.totalPages || pages.length || 1;
  const pageEntries = buildPageEntries(pages, currentPage, totalPages);

  const menuItems: ActionMenuItem[] = menuState.item
    ? [
        {
          label: "立即播放",
          onSelect: () => selectSearchResult(menuState.item!),
        },
        {
          label: isWatchlisted(menuState.item.detailUrl) ? "移出待看" : "加入待看",
          disabled: isWatchlistToggling(menuState.item.detailUrl),
          onSelect: () =>
            toggleWatchlist(
              {
                detailUrl: menuState.item!.detailUrl,
                dramaName: menuState.item!.title,
                cover: menuState.item!.cover,
                remark: menuState.item!.remark,
                meta: menuState.item!.meta,
                actors: menuState.item!.actors,
              },
              (text, tone) => {
                showToast(text, tone);
                setSearchStatus(text, tone);
              },
            ),
        },
        {
          label: "复制地址",
          disabled: !safeActionUrl(menuState.item.detailUrl),
          onSelect: async () => {
            const safeUrl = safeActionUrl(menuState.item!.detailUrl);
            if (!safeUrl) {
              return;
            }
            await copyAddress(safeUrl);
            showToast("地址已复制", "ok");
          },
        },
      ]
    : [];

  return (
    <main class="search-page">
      <section class="card search-card">
        <span class="card-sticker card-sticker-purple" aria-hidden="true">ROMANOVA × JJ20</span>

        <div class="search-head">
          <h3>搜索影片</h3>
          <div class="page-actions">
            <button
              type="button"
              class="btn btn-ghost btn-vod-trigger"
              onClick={openVodSourceSheet}
            >
              片源
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-library-trigger"
              aria-label={totalCount > 0 ? `打开我的片单（${totalCount}）` : "打开我的片单"}
              onClick={() => openLibrarySheet()}
            >
              <span>片单</span>
              {totalCount > 0 ? (
                <span class="library-trigger-badge" aria-hidden="true">
                  {totalCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-clear-search"
              onClick={clearSearchResults}
            >
              清空
            </button>
          </div>
        </div>

        <form class="search-row" onSubmit={handleSubmit}>
          <input
            id="searchInput"
            type="search"
            class="field-input"
            enterKeyHint="search"
            placeholder="输入片名或演员…"
            aria-label="搜索片名或演员"
            value={keyword}
            onInput={(event) => {
              searchKeyword.value = event.currentTarget.value;
            }}
          />
          <button
            id="searchButton"
            type="submit"
            class="btn btn-primary search-submit-btn"
            disabled={loading}
          >
            {loading ? "搜索中…" : "搜索"}
          </button>
        </form>

        <p
          class="status-banner"
          data-type={message.tone || undefined}
          role="status"
          aria-live="polite"
        >
          {message.text}
        </p>

        {showSearchEmptyState ? (
          <section class="search-empty-state" aria-label="搜索空态">
            <section class="search-history" aria-labelledby="search-history-title">
              <div class="search-history-head">
                <h4 id="search-history-title">最近搜索</h4>
                <button
                  type="button"
                  class="btn btn-ghost btn-compact search-history-clear"
                  disabled={history.length === 0}
                  onClick={clearSearchHistory}
                >
                  清空历史
                </button>
              </div>

              {history.length > 0 ? (
                <div class="search-history-list">
                  {history.map((item) => (
                    <div class="search-history-entry" key={item}>
                      <button
                        type="button"
                        class="search-history-chip"
                        aria-label={`搜索 ${item}`}
                        onClick={() => void searchDrama({ keyword: item })}
                      >
                        {item}
                      </button>
                      <button
                        type="button"
                        class="search-history-delete"
                        aria-label={`删除搜索历史 ${item}`}
                        onClick={() => removeSearchHistory(item)}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p class="search-empty-copy">输入片名或演员，开始找一部想看的影片</p>
              )}
            </section>

            {recentItems.length > 0 ? (
            <section class="search-recent-section" aria-labelledby="search-recent-title">
              <div class="search-recent-head">
                <h4 id="search-recent-title">继续观看</h4>
                <button
                  type="button"
                  class="btn btn-ghost btn-compact search-recent-all"
                  onClick={() => openLibrarySheet()}
                >
                  全部片单
                </button>
              </div>

                <div class="search-recent-list">
                  {recentItems.map((item) => {
                    const busy = recentBusy === item.id || recentBusy === "__all__";
                    const hasDuration = item.durationSeconds > 0;
                    const progressPct = hasDuration
                      ? Math.max(0, Math.min(100, Math.round((item.progressSeconds / item.durationSeconds) * 100)))
                      : 0;
                    const progressText = hasDuration
                      ? `${formatMediaTime(item.progressSeconds)} / ${formatMediaTime(item.durationSeconds)}`
                      : formatMediaTime(item.progressSeconds);
                    const episodeText =
                      item.episodeTitle || `第 ${item.episodeNumber || item.episodeIndex + 1} 集`;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        class={`search-recent-card${busy ? " is-busy" : ""}`}
                        disabled={busy}
                        aria-busy={busy ? "true" : undefined}
                        onClick={() => void selectRecentPlay(item)}
                      >
                        <span class="search-recent-card-body">
                          <strong class="search-recent-card-title">{item.dramaName}</strong>
                          <span class="search-recent-card-episode">{episodeText}</span>
                          <span
                            class="search-recent-progress"
                            aria-label={`观看进度 ${progressText}`}
                          >
                            <span class="search-recent-progress-track" aria-hidden="true">
                              <span
                                class="search-recent-progress-fill"
                                style={{ "--progress-width": `${progressPct}%` } as Record<string, string>}
                              />
                            </span>
                            <span class="search-recent-card-time">{progressText}</span>
                          </span>
                        </span>
                        <span class="search-recent-card-action">
                          {busy ? "正在接上…" : "继续观看"}
                        </span>
                      </button>
                    );
                  })}
                </div>

              {recentStatus.text ? (
                <p
                  class="search-recent-message"
                  data-type={recentStatus.tone || undefined}
                  role="status"
                  aria-live="polite"
                >
                  {recentStatus.text}
                </p>
              ) : null}
            </section>
            ) : null}

            {typeof FanMerchShelf !== "undefined" ? <FanMerchShelf /> : null}
          </section>
        ) : null}

        {loading || results.length > 0 ? (
          <div class="search-results">
            {loading ? (
              <SearchSkeletonList />
            ) : (
              <ul class="result-list" aria-busy={pagingBusy ? "true" : undefined}>
                {results.map((item) => {
                  const watchlisted = isWatchlisted(item.detailUrl);
                  const watchlistBusy = isWatchlistToggling(item.detailUrl);
                  const isSelected = selectedUrl === item.detailUrl;
                  const metaParts = [item.remark, item.meta, item.sourceName].filter(Boolean);

                  return (
                    <li
                      key={item.detailUrl}
                      class={`result-item${isSelected ? " is-selected" : ""}`}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        openMenuForItem(item, event.clientX, event.clientY);
                      }}
                      onPointerDown={(event) => {
                        if (event.pointerType === "mouse") {
                          return;
                        }
                        cancelLongPress();
                        pointerOriginRef.current = { x: event.clientX, y: event.clientY };
                        longPressTimerRef.current = window.setTimeout(() => {
                          longPressTimerRef.current = null;
                          suppressNextClickRef.current = true;
                          openMenuForItem(item, event.clientX, event.clientY);
                        }, 500);
                      }}
                      onPointerMove={(event) => {
                        if (!pointerOriginRef.current) {
                          return;
                        }
                        const dx = Math.abs(event.clientX - pointerOriginRef.current.x);
                        const dy = Math.abs(event.clientY - pointerOriginRef.current.y);
                        if (dx > 10 || dy > 10) {
                          cancelLongPress();
                        }
                      }}
                      onPointerUp={cancelLongPress}
                      onPointerCancel={cancelLongPress}
                    >
                      <button
                        type="button"
                        class="result-play"
                        onClick={() => {
                          if (suppressNextClickRef.current) {
                            suppressNextClickRef.current = false;
                            return;
                          }
                          void selectSearchResult(item);
                        }}
                      >
                        <CoverImage src={item.cover} alt={item.title} />
                        <div class="result-body">
                          <span class="result-title">{item.title}</span>
                          {metaParts.length > 0 ? (
                            <span class="result-meta">{metaParts.join(" · ")}</span>
                          ) : null}
                          {item.actors ? (
                            <span class="result-actors">
                              <strong>主演</strong>
                              <span>{item.actors}</span>
                            </span>
                          ) : null}
                          {item.desc ? <p class="result-desc">{item.desc}</p> : null}
                        </div>
                      </button>

                      <button
                        type="button"
                        class={`watchlist-toggle result-watchlist-toggle${watchlisted ? " is-active" : ""}`}
                        aria-pressed={watchlisted}
                        disabled={watchlistBusy}
                        onClick={() => {
                          void toggleWatchlist(
                            {
                              detailUrl: item.detailUrl,
                              dramaName: item.title,
                              cover: item.cover,
                              remark: item.remark,
                              meta: item.meta,
                              actors: item.actors,
                            },
                            (text, tone) => setSearchStatus(text, tone),
                          );
                        }}
                      >
                        {watchlisted ? "★ 已加入待看" : "☆ 加入待看"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {pagination && totalPages > 1 ? (
              <div class="result-pagination">
                <span class="result-pagination-status">
                  第 {currentPage} / {totalPages} 页
                </span>
                <div class="result-pagination-controls">
                  {pagination.previous ? (
                    <button
                      type="button"
                      class="result-page-button"
                      aria-label="上一页"
                      disabled={pagingBusy}
                      onClick={() =>
                        void searchDrama({
                          keyword,
                          page: pagination.previous!.page,
                          url: pagination.previous!.url,
                        })
                      }
                    >
                      ←
                    </button>
                  ) : null}
                  {pageEntries.map((entry) => {
                    if ("ellipsis" in entry) {
                      return (
                        <span key={entry.ellipsis} class="result-page-ellipsis" aria-hidden="true">
                          …
                        </span>
                      );
                    }
                    const isCurrent = Boolean(entry.current || entry.page === currentPage);
                    return (
                      <button
                        key={entry.page}
                        type="button"
                        class={`result-page-button${isCurrent ? " is-current" : ""}`}
                        disabled={isCurrent || pagingBusy}
                        aria-current={isCurrent ? "page" : undefined}
                        onClick={() =>
                          void searchDrama({
                            keyword,
                            page: entry.page,
                            url: entry.url,
                          })
                        }
                      >
                        {entry.page}
                      </button>
                    );
                  })}
                  {pagination.next ? (
                    <button
                      type="button"
                      class="result-page-button"
                      aria-label="下一页"
                      disabled={pagingBusy}
                      onClick={() =>
                        void searchDrama({
                          keyword,
                          page: pagination.next!.page,
                          url: pagination.next!.url,
                        })
                      }
                    >
                      →
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <ActionMenu
        open={menuState.open}
        title={menuState.item?.title || "快捷操作"}
        x={menuState.x}
        y={menuState.y}
        items={menuItems}
        onClose={() => setMenuState((prev) => ({ ...prev, open: false }))}
      />
    </main>
  );
}
