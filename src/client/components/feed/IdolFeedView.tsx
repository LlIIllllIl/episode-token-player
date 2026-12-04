import { useEffect, useRef, useState } from "preact/hooks";
import {
  LayoutGrid,
  LayoutList,
  Plus,
  RadioTower,
  Settings2,
} from "lucide-preact";
import "../../styles/feed.css";
import {
  feedDisplayPosts,
  feedHasMore,
  feedLoading,
  feedLoadingMore,
  feedLoaded,
  feedMessage,
  feedTotalStored,
  feedViewMode,
  loadFeed,
  loadMoreFeed,
  refreshFeed,
  setFeedIdolFilter,
  setFeedPlatformFilter,
  setFeedQuery,
  setFeedViewMode,
} from "../../stores/feed";
import { FeedSkeletonList } from "../primitives/Skeleton";
import { FeedTimelineCard } from "./FeedTimelineCard";
import { FeedLookbookCard } from "./FeedLookbookCard";
import { FeedManageSheet } from "./FeedManageSheet";
import { IdolFilterRail } from "./IdolFilterRail";
import { MediaLightbox } from "./MediaLightbox";
import { PlatformFilterBar } from "./PlatformFilterBar";
import type { IdolFeedPost } from "../../types";

interface LightboxState {
  post: IdolFeedPost;
  index: number;
}

export function IdolFeedView() {
  const posts = feedDisplayPosts.value;
  const loading = feedLoading.value;
  const loadingMore = feedLoadingMore.value;
  const loaded = feedLoaded.value;
  const stored = feedTotalStored.value;
  const emptyLibrary = stored === 0;
  const viewMode = feedViewMode.value;
  const hasMore = feedHasMore.value;
  const message = feedMessage.value;
  const [manageOpen, setManageOpen] = useState(false);
  const [manageAction, setManageAction] = useState<"add-source" | null>(null);
  const openManage = (action: "add-source" | null = null) => {
    setManageAction(action);
    setManageOpen(true);
  };
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void loadFeed();
  }, []);

  useEffect(() => {
    if (!hasMore) {
      return;
    }
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") {
      return;
    }
    // 提前 480px 预取下一页；posts.length 变化后重新 observe，
    // 这样短页时哨兵仍在视口内也能继续补载，加载失败时则不会自动重试。
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMoreFeed();
        }
      },
      { rootMargin: "0px 0px 480px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, posts.length]);

  const resetFilters = () => {
    setFeedIdolFilter("all");
    setFeedPlatformFilter("all");
    setFeedQuery("");
  };

  return (
    <div class={`view-container feed-view is-${viewMode}`}>
      <header class="feed-head">
        <h1 class="type-title-lg feed-title">星光动态志</h1>
        <div class="feed-head-actions">
          <div class="feed-view-toggle" role="group" aria-label="动态视图模式">
            <button
              type="button"
              class={viewMode === "timeline" ? "is-active" : ""}
              aria-pressed={viewMode === "timeline" ? "true" : "false"}
              aria-label="时间轴视图"
              title="时间轴视图"
              onClick={() => setFeedViewMode("timeline")}
            >
              <LayoutList size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>
            <button
              type="button"
              class={viewMode === "lookbook" ? "is-active" : ""}
              aria-pressed={viewMode === "lookbook" ? "true" : "false"}
              aria-label="画报视图"
              title="画报视图"
              onClick={() => setFeedViewMode("lookbook")}
            >
              <LayoutGrid size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            class="icon-btn is-bordered"
            aria-label="动态与偶像管理"
            title="动态与偶像管理"
            onClick={() => openManage()}
          >
            <Settings2 size={19} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </header>

      <aside class="feed-controls" aria-label="动态筛选">
        <IdolFilterRail />
        <PlatformFilterBar />
      </aside>

      <div class="feed-content">
        {message.text ? (
          <div class={`feed-message is-${message.tone || "warn"}`} role="status">
            <span>{message.text}</span>
            {!loading ? (
              <button
                type="button"
                class="section-link feed-message-retry"
                onClick={() => refreshFeed()}
              >
                重试
              </button>
            ) : null}
          </div>
        ) : null}

        {loading && !loaded ? (
          <FeedSkeletonList count={3} />
        ) : posts.length === 0 ? (
          <section class="feed-empty" aria-live="polite">
            <span class="feed-empty-icon" aria-hidden="true">
              <RadioTower size={28} strokeWidth={1.5} />
            </span>
            <strong>{emptyLibrary ? "暂无订阅动态" : "没有匹配的动态"}</strong>
            <div class="feed-empty-actions">
              {emptyLibrary ? null : (
                <button type="button" class="btn btn-ghost" onClick={resetFilters}>
                  清除筛选
                </button>
              )}
              <button
                type="button"
                class="btn btn-primary"
                onClick={() => openManage(emptyLibrary ? "add-source" : null)}
              >
                {emptyLibrary
                  ? <Plus size={15} strokeWidth={1.5} aria-hidden="true" />
                  : <Settings2 size={15} strokeWidth={1.5} aria-hidden="true" />}
                {emptyLibrary ? "添加订阅源" : "管理动态"}
              </button>
            </div>
          </section>
        ) : viewMode === "timeline" ? (
          <div class="feed-timeline">
            {posts.map((post) => (
              <FeedTimelineCard
                key={post.id}
                post={post}
                onOpenMedia={(index) => setLightbox({ post, index })}
              />
            ))}
          </div>
        ) : (
          <div class="feed-lookbook" aria-label="画报视图">
            {posts.map((post) => (
              <FeedLookbookCard
                key={post.id}
                post={post}
                onOpen={() => setLightbox({ post, index: 0 })}
              />
            ))}
          </div>
        )}

        {hasMore ? (
          <div class="feed-load-more" ref={loadMoreSentinelRef}>
            {loadingMore ? (
              <span class="feed-load-more-status" role="status">
                <span class="spinner" aria-hidden="true" />
                加载中…
              </span>
            ) : (
              <button type="button" class="btn btn-ghost" onClick={() => loadMoreFeed()}>
                加载更多
              </button>
            )}
          </div>
        ) : null}
      </div>

      <FeedManageSheet
        open={manageOpen}
        initialAction={manageAction}
        onClose={() => {
          setManageOpen(false);
          setManageAction(null);
        }}
      />
      {lightbox ? (
        <MediaLightbox
          post={lightbox.post}
          startIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      ) : null}
    </div>
  );
}
