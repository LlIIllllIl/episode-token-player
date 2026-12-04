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
        <div class="feed-head-copy">
          <p class="eyebrow feed-eyebrow">
            <span>IDOL SOCIAL FEED</span>
            <span class="feed-eyebrow-sep" aria-hidden="true">·</span>
            <span class="feed-eyebrow-date">0917 × 0327</span>
          </p>
          <div class="feed-title-row">
            <h1 class="type-title-lg">星光动态志</h1>
            <span class="badge is-foil">实时营业</span>
          </div>
          <p class="feed-sub">双宝的 Ins / X / 微博 / YouTube / B站，一次收进星光时间轴。</p>
        </div>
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
          <p class={`feed-message is-${message.tone || "warn"}`} role="status">
            {message.text}
          </p>
        ) : null}

        {loading && !loaded ? (
          <FeedSkeletonList count={3} />
        ) : posts.length === 0 ? (
          <section class="feed-empty" aria-live="polite">
            <span class="feed-empty-icon" aria-hidden="true">
              <RadioTower size={28} strokeWidth={1.5} />
            </span>
            <strong>{emptyLibrary ? "动态流还是空的" : "这组筛选暂时没有匹配动态"}</strong>
            <p>
              {emptyLibrary
                ? "添加一个 RSS / Atom / JSON 订阅源（支持 YouTube 官方 Feed 与 B站），同步后动态流就会亮起来。"
                : "换个偶像、平台或关键词，或清除筛选后再看看。"}
            </p>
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
                正在加载更多动态…
              </span>
            ) : (
              <button type="button" class="btn btn-ghost" onClick={() => loadMoreFeed()}>
                加载更多动态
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
