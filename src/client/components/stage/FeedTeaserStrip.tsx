import { useEffect } from "preact/hooks";
import { ChevronRight } from "lucide-preact";
import {
  feedDisplayPosts,
  feedLoaded,
  feedLoading,
  loadFeed,
} from "../../stores/feed";
import { plainFeedSummary } from "../../services/feedRichText";
import { findIdol } from "../../stores/idols";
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
        <div class="stage-section-title">
          <h2 id="feed-teaser-title">偶像最新动态</h2>
        </div>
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
        {posts.map((post) => {
          const idol = findIdol(post.idolId);
          return (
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
                  <strong>{idol?.name || post.authorName}</strong>
                  <small>{formatRelativeTime(post.publishedAt)}</small>
                </span>
                {post.isPinned ? <span class="badge is-foil">置顶</span> : null}
              </span>
              <span class="feed-teaser-text">{plainFeedSummary(post.textContent)}</span>
              <span class="feed-teaser-foot">
                <span>{post.locationLabel || "舞台幕后"}</span>
                <span class="feed-teaser-open">阅读全文</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
