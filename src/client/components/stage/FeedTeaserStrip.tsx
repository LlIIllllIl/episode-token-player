import { useEffect } from "preact/hooks";
import { ChevronRight } from "lucide-preact";
import {
  feedDisplayPosts,
  feedLoaded,
  feedLoading,
  feedPostDisplayName,
  loadFeed,
} from "../../stores/feed";
import { plainFeedSummary } from "../../services/feedRichText";
import { setRoute } from "../../stores/router";
import { formatRelativeTime } from "../../utils/time";
import { PlatformMark } from "../primitives/PlatformMark";

export function FeedTeaserStrip() {
  const posts = feedDisplayPosts.value.slice(0, 2);

  useEffect(() => {
    if (!feedLoaded.value && !feedLoading.value) {
      void loadFeed();
    }
  }, []);

  if (posts.length === 0) {
    return null;
  }

  return (
    <section class="stage-section feed-teaser-section" aria-labelledby="feed-teaser-title">
      <div class="section-head">
        <h2 id="feed-teaser-title">偶像最新动态</h2>
        <button
          type="button"
          class="section-link"
          onClick={() => setRoute("feed")}
        >
          动态流
          <ChevronRight size={15} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      <div class="feed-teaser-list">
        {posts.map((post) => (
          <button
            key={post.id}
            type="button"
            class="feed-teaser-card"
            onClick={() => setRoute("feed")}
          >
            <span class="feed-teaser-head">
              <span class={`feed-platform is-${post.platform}`} aria-hidden="true">
                <PlatformMark platform={post.platform} />
              </span>
              <span class="feed-teaser-author">
                <strong>{feedPostDisplayName(post)}</strong>
                <small>{formatRelativeTime(post.publishedAt)}</small>
              </span>
              {post.isPinned ? <span class="badge is-foil">置顶</span> : null}
              <ChevronRight size={15} strokeWidth={1.5} class="feed-teaser-chevron" aria-hidden="true" />
            </span>
            <span class="feed-teaser-text">{plainFeedSummary(post.textContent)}</span>
            {post.locationLabel ? (
              <span class="feed-teaser-location">{post.locationLabel}</span>
            ) : null}
          </button>
        ))}
      </div>
    </section>
  );
}
