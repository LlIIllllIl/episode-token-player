import { safeActionUrl } from "@legacy/features/context-menu.js";
import { useRef, useState } from "preact/hooks";
import {
  activeLibraryTab,
  clearRecentPlays,
  clearWatchlist,
  closeLibrarySheet,
  librarySheetOpen,
  loadRecentPlays,
  loadWatchlist,
  recentBusyId,
  recentError,
  recentLoading,
  recentMessage,
  recentPlays,
  removeRecentPlay,
  removeWatchlistItem,
  setLibraryTab,
  watchlist,
  watchlistBusyId,
  watchlistError,
  watchlistLoading,
  watchlistMessage,
} from "../../stores/library";
import { fanTicketCount } from "../../stores/fanJournal";
import { selectRecentPlay, selectWatchlistItem } from "../../stores/player";
import { BottomSheet } from "../primitives/BottomSheet";
import { CollectionSkeletonList } from "../primitives/Skeleton";
import { FanJournalTab } from "./FanJournalTab";

const LIBRARY_TAB_ORDER = ["recent", "watchlist", "journal"] as const;

function formatMediaTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (val: number) => String(val).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function WatchlistCover({ src, alt }: { src?: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const cleanSrc = safeActionUrl(src || "");

  if (!cleanSrc || failed) {
    return (
      <div class="watchlist-cover is-empty">
        <span>{failed ? "剧照失效" : "待补剧照"}</span>
      </div>
    );
  }

  return (
    <div class="watchlist-cover">
      <img
        src={cleanSrc}
        alt={`${alt} 剧照`}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

export function LibrarySheet() {
  const open = librarySheetOpen.value;
  const tab = activeLibraryTab.value;
  const recentItems = recentPlays.value;
  const watchlistItems = watchlist.value;
  const recentTabRef = useRef<HTMLButtonElement | null>(null);
  const watchlistTabRef = useRef<HTMLButtonElement | null>(null);
  const journalTabRef = useRef<HTMLButtonElement | null>(null);

  const handleTabKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    const currentIndex = Math.max(0, LIBRARY_TAB_ORDER.indexOf(tab));
    const step = event.key === "ArrowRight" ? 1 : -1;
    const nextTab = LIBRARY_TAB_ORDER[(currentIndex + step + LIBRARY_TAB_ORDER.length) % LIBRARY_TAB_ORDER.length];
    setLibraryTab(nextTab, true);
    if (nextTab === "recent") {
      recentTabRef.current?.focus();
    } else if (nextTab === "watchlist") {
      watchlistTabRef.current?.focus();
    } else {
      journalTabRef.current?.focus();
    }
  };

  return (
    <BottomSheet
      id="librarySheet"
      open={open}
      title="我的片单"
      accent="purple"
      onClose={closeLibrarySheet}
    >
      <div class="library-tabs" role="tablist" aria-label="片单分类">
        <button
          ref={recentTabRef}
          type="button"
          role="tab"
          aria-selected={tab === "recent"}
          tabIndex={tab === "recent" ? 0 : -1}
          class={`library-tab${tab === "recent" ? " is-active" : ""}`}
          onClick={() => setLibraryTab("recent", true)}
          onKeyDown={handleTabKeyDown}
        >
          <span>继续观看</span>
          <span class="library-tab-count">{recentItems.length}</span>
        </button>

        <button
          ref={watchlistTabRef}
          type="button"
          role="tab"
          aria-selected={tab === "watchlist"}
          tabIndex={tab === "watchlist" ? 0 : -1}
          class={`library-tab${tab === "watchlist" ? " is-active" : ""}`}
          onClick={() => setLibraryTab("watchlist", true)}
          onKeyDown={handleTabKeyDown}
        >
          <span>待看</span>
          <span class="library-tab-count">{watchlistItems.length}</span>
        </button>

        <button
          ref={journalTabRef}
          type="button"
          role="tab"
          aria-selected={tab === "journal"}
          tabIndex={tab === "journal" ? 0 : -1}
          class={`library-tab${tab === "journal" ? " is-active" : ""}`}
          onClick={() => setLibraryTab("journal", true)}
          onKeyDown={handleTabKeyDown}
        >
          <span>观影手账</span>
          <span class="library-tab-count">{fanTicketCount.value}</span>
        </button>
      </div>

      {tab === "recent" ? (
        <section class="collection-panel" role="tabpanel" aria-label="继续观看">
          <div class="collection-panel-head">
            <span
              class="collection-message"
              data-type={recentMessage.value.tone || undefined}
            >
              {recentMessage.value.text || `共 ${recentItems.length} 条记录`}
            </span>
            <div class="collection-actions">
              <button
                type="button"
                class="btn btn-ghost btn-compact"
                disabled={recentLoading.value}
                onClick={() => void loadRecentPlays({ loading: true })}
              >
                {recentError.value ? "重试" : "刷新"}
              </button>
              <button
                type="button"
                class="btn btn-danger btn-compact"
                disabled={recentItems.length === 0 || recentLoading.value}
                onClick={() => void clearRecentPlays()}
              >
                清空
              </button>
            </div>
          </div>

          {recentLoading.value && recentItems.length === 0 ? (
            <CollectionSkeletonList />
          ) : recentError.value && recentItems.length === 0 ? (
            <div class="collection-empty is-warn">暂时无法同步继续观看记录</div>
          ) : recentItems.length === 0 ? (
            <div class="collection-empty">还没有播放记录</div>
          ) : (
            <div class="collection-list">
              {recentItems.map((item) => {
                const busy = recentBusyId.value === item.id;
                const hasDuration = item.durationSeconds > 0;
                const progressPct = hasDuration
                  ? Math.max(0, Math.min(100, Math.round((item.progressSeconds / item.durationSeconds) * 100)))
                  : 0;

                return (
                  <article key={item.id} class="collection-item">
                    <button
                      type="button"
                      class="collection-play"
                      disabled={busy}
                      onClick={() => void selectRecentPlay(item)}
                    >
                      <span class="recent-play-mark" aria-hidden="true">
                        ▶
                      </span>
                      <div class="collection-copy">
                        <span class="collection-title">{item.dramaName}</span>
                        <span class="collection-sub">
                          {item.episodeTitle || `第 ${item.episodeNumber || item.episodeIndex + 1} 集`}
                        </span>
                        {item.progressSeconds > 0 ? (
                          <div class="recent-progress">
                            <span
                              class="recent-progress-bar"
                              style={{ "--progress-width": `${progressPct}%` } as Record<string, string>}
                            />
                            <span class="recent-progress-text">
                              {formatMediaTime(item.progressSeconds)}
                              {hasDuration ? ` / ${formatMediaTime(item.durationSeconds)}` : ""}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </button>
                    <button
                      type="button"
                      class="collection-remove"
                      aria-label={`移除 ${item.dramaName}`}
                      disabled={busy}
                      onClick={() => void removeRecentPlay(item)}
                    >
                      ×
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : tab === "watchlist" ? (
        <section class="collection-panel" role="tabpanel" aria-label="待看">
          <div class="collection-panel-head">
            <span
              class="collection-message"
              data-type={watchlistMessage.value.tone || undefined}
            >
              {watchlistMessage.value.text || `共 ${watchlistItems.length} 部待看`}
            </span>
            <div class="collection-actions">
              <button
                type="button"
                class="btn btn-ghost btn-compact"
                disabled={watchlistLoading.value}
                onClick={() => void loadWatchlist({ loading: true })}
              >
                {watchlistError.value ? "重试" : "刷新"}
              </button>
              <button
                type="button"
                class="btn btn-danger btn-compact"
                disabled={watchlistItems.length === 0 || watchlistLoading.value}
                onClick={() => void clearWatchlist()}
              >
                清空
              </button>
            </div>
          </div>

          {watchlistLoading.value && watchlistItems.length === 0 ? (
            <CollectionSkeletonList />
          ) : watchlistError.value && watchlistItems.length === 0 ? (
            <div class="collection-empty is-warn">暂时无法同步待看清单</div>
          ) : watchlistItems.length === 0 ? (
            <div class="collection-empty">还没有待看的片子</div>
          ) : (
            <div class="collection-list">
              {watchlistItems.map((item) => {
                const busy = watchlistBusyId.value === item.id;
                const subtitle = [item.remark, item.meta, item.actors].filter(Boolean).join(" · ");

                return (
                  <article key={item.id} class="collection-item is-watchlist">
                    <button
                      type="button"
                      class="collection-play"
                      disabled={busy}
                      onClick={() => void selectWatchlistItem(item)}
                    >
                      <WatchlistCover src={item.cover} alt={item.dramaName} />
                      <div class="collection-copy">
                        <span class="collection-title">{item.dramaName}</span>
                        <span class="collection-sub">{subtitle || "准备找时间看"}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      class="collection-remove"
                      aria-label={`移除 ${item.dramaName}`}
                      disabled={busy}
                      onClick={() => void removeWatchlistItem(item)}
                    >
                      ×
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <FanJournalTab />
      )}
    </BottomSheet>
  );
}
