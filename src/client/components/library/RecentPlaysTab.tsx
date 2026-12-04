import { Clock3, Play, RefreshCw, Trash2 } from "lucide-preact";
import {
  clearRecentPlays,
  loadRecentPlays,
  recentBusyId,
  recentLoading,
  recentMessage,
  recentPlays,
  removeRecentPlay,
  watchlist,
} from "../../stores/library";
import { requestPlayFromRecent } from "../../stores/playRequest";
import { setRoute } from "../../stores/router";
import { formatMediaTime, formatRelativeTime, progressPercent } from "../../utils/time";
import type { RecentPlayItem } from "../../types";
import { ImageWithFallback } from "../primitives/ImageWithFallback";
import { LibrarySkeletonList } from "../primitives/Skeleton";

function coverForRecent(item: RecentPlayItem): string {
  if (item.cover) {
    return item.cover;
  }
  const matched = watchlist.value.find((entry) => entry.detailUrl === item.detailUrl)
    || watchlist.value.find((entry) => entry.dramaName === item.dramaName);
  return matched?.cover || "";
}

export function RecentPlaysTab() {
  const items = recentPlays.value;
  const loading = recentLoading.value;
  const message = recentMessage.value;
  const busyId = recentBusyId.value;

  const showToolbar = items.length > 0 || loading || Boolean(message.text);

  return (
    <div class="library-tab-panel recent-panel">
      {showToolbar ? (
        <div class="library-toolbar">
          <p
            class={`library-status${message.tone ? ` is-${message.tone}` : ""}`}
            role="status"
            aria-live="polite"
          >
            {message.text || (items.length > 0 ? `${items.length} 条记录` : "")}
          </p>
          <div class="library-toolbar-actions">
            <button
              type="button"
              class="icon-btn is-bordered"
              aria-label="刷新最近播放"
              disabled={loading}
              onClick={() => void loadRecentPlays({ loading: true })}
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
                onClick={() => void clearRecentPlays()}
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
            <Clock3 size={26} strokeWidth={1.5} />
          </span>
          <strong>暂无播放记录</strong>
          <div class="library-empty-actions">
            <button type="button" class="btn btn-primary" onClick={() => setRoute("stage")}>
              去星光大厅
            </button>
            <button
              type="button"
              class="icon-btn is-bordered"
              aria-label="刷新最近播放"
              onClick={() => void loadRecentPlays({ loading: true })}
            >
              <RefreshCw size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div class="recent-list">
          {items.map((item) => {
            const busy = busyId === item.id || busyId === "__all__";
            const percent = progressPercent(item.progressSeconds, item.durationSeconds);
            const episodeTitle = item.episodeTitle || `第 ${item.episodeNumber || item.episodeIndex + 1} 集`;
            return (
              <article key={item.id} class="recent-item">
                <button
                  type="button"
                  class="recent-main"
                  aria-label={`继续观看 ${item.dramaName} ${episodeTitle}`}
                  disabled={busy}
                  onClick={() => requestPlayFromRecent(item)}
                >
                  <span class="recent-art" aria-hidden="true">
                    <ImageWithFallback
                      src={coverForRecent(item)}
                      alt={item.dramaName}
                      fallbackLabel={item.dramaName}
                      loading="lazy"
                    />
                    <span class="recent-play-badge">
                      <Play size={13} strokeWidth={1.8} fill="currentColor" />
                    </span>
                  </span>
                  <span class="recent-copy">
                    <strong>{item.dramaName}</strong>
                    <span class="recent-sub">
                      {episodeTitle}
                      <span aria-hidden="true"> · </span>
                      {formatRelativeTime(item.updatedAt)}
                    </span>
                    <span
                      class="recent-progress"
                      style={{ "--recent-progress": `${percent}%` } as Record<string, string>}
                      aria-hidden="true"
                    >
                      <i />
                    </span>
                    <span class="recent-time numeric">
                      {item.progressSeconds > 0 ? formatMediaTime(item.progressSeconds) : "从头播放"}
                      {item.durationSeconds > 0 ? ` / ${formatMediaTime(item.durationSeconds)}` : ""}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  class="icon-btn recent-remove"
                  aria-label={`移除 ${item.dramaName} 的播放记录`}
                  disabled={busy}
                  onClick={() => void removeRecentPlay(item)}
                >
                  {busy && busyId === item.id ? (
                    <span class="spinner" aria-hidden="true" />
                  ) : (
                    <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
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
