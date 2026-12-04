import { Bookmark, Play, RefreshCw, Trash2 } from "lucide-preact";
import {
  clearWatchlist,
  loadWatchlist,
  removeWatchlistItem,
  watchlist,
  watchlistBusyId,
  watchlistLoading,
  watchlistMessage,
} from "../../stores/library";
import { requestPlayFromWatchlist } from "../../stores/playRequest";
import { setRoute } from "../../stores/router";
import { ImageWithFallback } from "../primitives/ImageWithFallback";
import { LibrarySkeletonList } from "../primitives/Skeleton";

export function WatchlistTab() {
  const items = watchlist.value;
  const loading = watchlistLoading.value;
  const message = watchlistMessage.value;
  const busyId = watchlistBusyId.value;

  const showToolbar = items.length > 0 || loading || Boolean(message.text);

  return (
    <div class="library-tab-panel watchlist-panel">
      {showToolbar ? (
        <div class="library-toolbar">
          <p
            class={`library-status${message.tone ? ` is-${message.tone}` : ""}`}
            role="status"
            aria-live="polite"
          >
            {message.text || (items.length > 0 ? `${items.length} 部待看` : "")}
          </p>
          <div class="library-toolbar-actions">
            <button
              type="button"
              class="icon-btn is-bordered"
              aria-label="刷新待看清单"
              disabled={loading}
              onClick={() => void loadWatchlist({ loading: true })}
            >
              {loading ? (
                <span class="spinner" aria-hidden="true" />
              ) : (
                <RefreshCw size={16} strokeWidth={1.5} aria-hidden="true" />
              )}
            </button>
            {items.length > 0 ? (
              <button
                type="button"
                class="btn btn-danger"
                disabled={loading || busyId === "__all__"}
                onClick={() => void clearWatchlist()}
              >
                <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                清空
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <p class="visually-hidden" role="status" aria-live="polite" />
      )}

      {loading && items.length === 0 ? (
        <LibrarySkeletonList count={4} />
      ) : items.length === 0 ? (
        <div class="empty-state library-empty">
          <span class="empty-icon" aria-hidden="true">
            <Bookmark size={26} strokeWidth={1.5} />
          </span>
          <strong>暂无待看剧集</strong>
          <div class="library-empty-actions">
            <button type="button" class="btn btn-primary" onClick={() => setRoute("stage")}>
              去星光大厅
            </button>
            <button
              type="button"
              class="icon-btn is-bordered"
              aria-label="刷新待看清单"
              onClick={() => void loadWatchlist({ loading: true })}
            >
              <RefreshCw size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div class="watch-grid">
          {items.map((item) => {
            const busy = busyId === item.id || busyId === "__all__";
            const subtitle = [item.remark, item.meta].filter(Boolean).join(" · ") || item.actors;
            return (
              <article key={item.id} class="watch-card">
                <button
                  type="button"
                  class="watch-card-main"
                  aria-label={`播放待看 ${item.dramaName}`}
                  disabled={busy}
                  onClick={() => requestPlayFromWatchlist(item)}
                >
                  <span class="watch-card-cover">
                    <ImageWithFallback src={item.cover} alt={item.dramaName} fallbackLabel={item.dramaName} />
                    <span class="watch-card-play" aria-hidden="true">
                      <Play size={17} strokeWidth={1.5} fill="currentColor" />
                    </span>
                  </span>
                  <span class="watch-card-copy">
                    <strong>{item.dramaName}</strong>
                    {subtitle ? <span>{subtitle}</span> : null}
                  </span>
                </button>
                <button
                  type="button"
                  class="icon-btn watch-card-remove"
                  aria-label={`从待看移除 ${item.dramaName}`}
                  disabled={busy}
                  onClick={() => void removeWatchlistItem(item)}
                >
                  {busyId === item.id ? (
                    <span class="spinner" aria-hidden="true" />
                  ) : (
                    <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                  )}
                </button>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
