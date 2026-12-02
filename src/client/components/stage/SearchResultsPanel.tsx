import { useEffect, useRef, useState } from "preact/hooks";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  MoreHorizontal,
  Play,
  SearchX,
  Star,
} from "lucide-preact";
import { copyText } from "../../services/clipboard";
import { vibrate } from "../../services/haptics";
import {
  activeSearchQuery,
  clearSearchResults,
  goToSearchPage,
  searchBusy,
  searchCurrentPage,
  searchLoading,
  searchMessage,
  searchPagination,
  searchResults,
  searchTotalPages,
  selectedResultDetailUrl,
} from "../../stores/search";
import {
  isWatchlisted,
  isWatchlistToggling,
  toggleWatchlist,
} from "../../stores/library";
import { requestPlayFromSearch } from "../../stores/playRequest";
import { showToast } from "../../stores/ui";
import { SearchSkeletonList } from "../primitives/Skeleton";
import { ImageWithFallback } from "../primitives/ImageWithFallback";
import { ActionMenu } from "../primitives/ActionMenu";
import type { PaginationData, PaginationTarget, SearchResultItem } from "../../types";

interface PageToken {
  type: "page";
  page: number;
  target: PaginationTarget | null;
}

interface EllipsisToken {
  type: "ellipsis";
  key: string;
}

function buildPageTokens(
  pagination: PaginationData,
  currentPage: number,
  totalPages: number,
): Array<PageToken | EllipsisToken> {
  const numbers = new Set<number>([1, totalPages, currentPage]);
  if (currentPage > 1) {
    numbers.add(currentPage - 1);
  }
  if (currentPage < totalPages) {
    numbers.add(currentPage + 1);
  }
  const sorted = [...numbers].filter((page) => page >= 1 && page <= totalPages).sort((left, right) => left - right);
  const tokens: Array<PageToken | EllipsisToken> = [];
  let previous = 0;
  for (const page of sorted) {
    if (previous > 0 && page - previous > 1) {
      tokens.push({ type: "ellipsis", key: `gap-${previous}-${page}` });
    }
    tokens.push({
      type: "page",
      page,
      target: pagination.pages?.find((target) => target.page === page) || null,
    });
    previous = page;
  }
  return tokens;
}

function ResultCard({ item }: { item: SearchResultItem }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const pressTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const guardTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);
  const watchlisted = isWatchlisted(item.detailUrl);
  const toggling = isWatchlistToggling(item.detailUrl);
  const selected = selectedResultDetailUrl.value === item.detailUrl;

  useEffect(() => () => {
    if (pressTimerRef.current) {
      globalThis.clearTimeout(pressTimerRef.current);
    }
    if (guardTimerRef.current) {
      globalThis.clearTimeout(guardTimerRef.current);
    }
  }, []);

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      globalThis.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const openMenu = () => {
    clearPressTimer();
    setMenuOpen(true);
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    clearPressTimer();
    pressStartRef.current = { x: event.clientX, y: event.clientY };
    pressTimerRef.current = globalThis.setTimeout(() => {
      pressTimerRef.current = null;
      suppressClickRef.current = true;
      vibrate("tap");
      openMenu();
      guardTimerRef.current = globalThis.setTimeout(() => {
        guardTimerRef.current = null;
        suppressClickRef.current = false;
      }, 700);
    }, 500);
  };

  const handlePointerMove = (event: PointerEvent) => {
    const start = pressStartRef.current;
    if (!start) {
      return;
    }
    if (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) {
      clearPressTimer();
      pressStartRef.current = null;
    }
  };

  const endPress = () => {
    clearPressTimer();
    pressStartRef.current = null;
  };

  const handlePlay = () => {
    if (suppressClickRef.current) {
      return;
    }
    requestPlayFromSearch(item);
  };

  const handleCopy = async () => {
    let absolute = item.detailUrl;
    try {
      absolute = new URL(item.detailUrl, window.location.origin).toString();
    } catch {
      // 非法链接保持原值，交由复制结果提示。
    }
    const copied = await copyText(absolute);
    showToast(copied ? "片库地址已复制" : "复制失败，请长按地址手动复制", copied ? "ok" : "warn");
  };

  return (
    <>
      <article
        class={`search-result-card${selected ? " is-selected" : ""}`}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu();
        }}
      >
        <button
          type="button"
          class="search-result-main"
          aria-label={`${item.title}，立即播放`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endPress}
          onPointerCancel={endPress}
          onPointerLeave={endPress}
          onClick={handlePlay}
        >
          <span class="search-result-cover">
            <ImageWithFallback src={item.cover} alt={item.title} fallbackLabel={item.title} />
          </span>
          <span class="search-result-copy">
            <strong class="search-result-title">{item.title}</strong>
            <span class="search-result-tags">
              {item.remark ? <span class="badge is-accent">{item.remark}</span> : null}
              {item.meta ? <span class="search-result-meta">{item.meta}</span> : null}
              {item.channelName || item.sourceName ? (
                <span class="search-result-source">{item.channelName || item.sourceName}</span>
              ) : null}
            </span>
            {item.actors ? (
              <span class="search-result-actors">
                <span>主演</span>
                {item.actors}
              </span>
            ) : null}
            {item.desc ? <span class="search-result-desc">{item.desc}</span> : null}
          </span>
        </button>

        <button
          type="button"
          class={`search-result-star${watchlisted ? " is-watched" : ""}`}
          aria-label={watchlisted ? `将 ${item.title} 移出待看` : `将 ${item.title} 加入待看`}
          aria-pressed={watchlisted ? "true" : "false"}
          aria-busy={toggling ? "true" : undefined}
          disabled={toggling}
          onClick={() => {
            void toggleWatchlist({
              detailUrl: item.detailUrl,
              dramaName: item.title,
              cover: item.cover,
              remark: item.remark,
              meta: item.meta,
              actors: item.actors,
            });
          }}
        >
          {toggling ? (
            <span class="spinner" aria-hidden="true" />
          ) : (
            <Star
              size={18}
              strokeWidth={1.5}
              fill={watchlisted ? "currentColor" : "none"}
              aria-hidden="true"
            />
          )}
        </button>

        <button
          type="button"
          class="search-result-more"
          aria-label={`${item.title} 的更多操作`}
          onClick={openMenu}
        >
          <MoreHorizontal size={18} strokeWidth={1.6} aria-hidden="true" />
        </button>
      </article>

      <ActionMenu
        open={menuOpen}
        title={item.title}
        subtitle="长按结果也能再次呼出这个快捷菜单"
        onClose={() => setMenuOpen(false)}
        items={[
          {
            id: "play",
            label: "立即播放",
            description: "解析播放源并进入星光剧场",
            Icon: Play,
            onSelect: () => requestPlayFromSearch(item),
          },
          {
            id: "watchlist",
            label: watchlisted ? "移出待看" : "加入待看",
            description: watchlisted ? "从服务端待看清单移除" : "同步到所有设备的待看清单",
            Icon: Star,
            onSelect: () => {
              void toggleWatchlist({
                detailUrl: item.detailUrl,
                dramaName: item.title,
                cover: item.cover,
                remark: item.remark,
                meta: item.meta,
                actors: item.actors,
              });
            },
          },
          {
            id: "copy",
            label: "复制片库地址",
            description: "复制可直达详情页的链接",
            Icon: Copy,
            onSelect: () => {
              void handleCopy();
            },
          },
        ]}
      />
    </>
  );
}

export function SearchResultsPanel() {
  const query = activeSearchQuery.value;
  const results = searchResults.value;
  const loading = searchLoading.value;
  const busy = searchBusy.value;
  const pagination = searchPagination.value;
  const currentPage = searchCurrentPage.value;
  const totalPages = searchTotalPages.value;
  const message = searchMessage.value;
  const pageTokens = buildPageTokens(pagination, currentPage, totalPages);
  const previous = pagination.previous || null;
  const next = pagination.next || null;

  const goToPage = (page: number, url = "") => {
    if (busy) {
      return;
    }
    void goToSearchPage(page, url);
  };

  return (
    <section class="search-results" aria-labelledby="search-results-title">
      <div class="search-results-head">
        <button
          type="button"
          class="search-back"
          onClick={clearSearchResults}
        >
          <ArrowLeft size={17} strokeWidth={1.6} aria-hidden="true" />
          返回大厅
        </button>
        <span class="eyebrow">SEARCH RESULTS</span>
      </div>

      <div class="search-results-title-row">
        <h1 id="search-results-title" class="type-title-lg">
          「{query || "关键词"}」的搜片结果
        </h1>
        {results.length > 0 ? <span class="badge">{results.length} 条本页</span> : null}
      </div>

      <p
        class={`search-status${message.tone ? ` is-${message.tone}` : ""}`}
        role="status"
        aria-live="polite"
      >
        {message.text}
      </p>

      {loading ? (
        <SearchSkeletonList count={4} />
      ) : results.length === 0 ? (
        <div class="empty-state search-empty" role="status">
          <span class="empty-icon" aria-hidden="true">
            <SearchX size={26} strokeWidth={1.5} />
          </span>
          <strong>星轨里暂时没有这部片</strong>
          <span>{message.text || "换一个剧名、演员，或试试双宝的暗号。"}</span>
          <button type="button" class="btn btn-ghost" onClick={clearSearchResults}>
            回大厅重新搜索
          </button>
        </div>
      ) : (
        <>
          <div class={`search-result-list${busy ? " is-paging" : ""}`} aria-busy={busy ? "true" : undefined}>
            {results.map((item) => (
              <ResultCard key={`${item.detailUrl}-${item.title}`} item={item} />
            ))}
          </div>

          {totalPages > 1 ? (
            <nav class="search-pager" aria-label="搜索结果分页">
              <button
                type="button"
                class="search-page-arrow"
                aria-label="上一页"
                disabled={!previous || busy}
                onClick={() => previous && goToPage(previous.page, previous.url)}
              >
                <ChevronLeft size={18} strokeWidth={1.6} aria-hidden="true" />
              </button>

              <div class="search-page-numbers">
                {pageTokens.map((token) => (
                  token.type === "ellipsis" ? (
                    <span key={token.key} class="search-page-ellipsis" aria-hidden="true">…</span>
                  ) : (
                    <button
                      key={`page-${token.page}`}
                      type="button"
                      class={`search-page-number${token.page === currentPage ? " is-current" : ""}`}
                      aria-label={`第 ${token.page} 页`}
                      aria-current={token.page === currentPage ? "page" : undefined}
                      disabled={busy}
                      onClick={() => goToPage(token.page, token.target?.url || "")}
                    >
                      {token.page}
                    </button>
                  )
                ))}
              </div>

              <button
                type="button"
                class="search-page-arrow"
                aria-label="下一页"
                disabled={!next || busy}
                onClick={() => next && goToPage(next.page, next.url)}
              >
                <ChevronRight size={18} strokeWidth={1.6} aria-hidden="true" />
              </button>
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}
