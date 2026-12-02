import { useState } from "preact/hooks";
import { ExternalLink, Heart, Trash2 } from "lucide-preact";
import { findIdol } from "../../stores/idols";
import { removeSavedFeedPost, savedFeedPosts } from "../../stores/journal";
import { setRoute } from "../../stores/router";
import { formatRelativeTime } from "../../utils/time";
import { safeExternalUrl } from "../../utils/url";
import { PlatformMark, platformLabel } from "../primitives/PlatformMark";
import { FeedMedia } from "../feed/FeedMedia";

export function SavedFeedTab() {
  const posts = savedFeedPosts.value;
  const [expandedId, setExpandedId] = useState("");

  return (
    <div class="library-tab-panel saved-feed-panel">
      <div class="library-toolbar">
        <p class="library-status" role="status" aria-live="polite">
          {posts.length > 0 ? `${posts.length} 条已收藏动态` : "收藏的偶像动态会留在这里"}
        </p>
        <div class="library-toolbar-actions">
          <button
            type="button"
            class="btn btn-ghost"
            onClick={() => setRoute("feed")}
          >
            去动态流
          </button>
        </div>
      </div>

      {posts.length === 0 ? (
        <div class="empty-state library-empty">
          <span class="empty-icon" aria-hidden="true">
            <Heart size={26} strokeWidth={1.5} />
          </span>
          <strong>还没有收藏动态</strong>
          <span>在动态流点亮爱心，想反复看的营业瞬间就会收进手账。</span>
          <button type="button" class="btn btn-ghost" onClick={() => setRoute("feed")}>
            打开动态流
          </button>
        </div>
      ) : (
        <div class="saved-feed-list">
          {posts.map((post) => {
            const idol = findIdol(post.idolId);
            const expanded = expandedId === post.id;
            const originalUrl = safeExternalUrl(post.originalUrl);
            return (
              <article key={post.id} class="saved-feed-card">
                <header class="saved-feed-head">
                  <span class={`feed-platform is-${post.platform}`} aria-hidden="true">
                    <PlatformMark platform={post.platform} size={16} />
                  </span>
                  <span class="saved-feed-author">
                    <strong>{idol?.name || post.authorName || post.authorHandle}</strong>
                    <small>
                      {platformLabel(post.platform)} · 收藏于 {formatRelativeTime(post.savedAt)}
                    </small>
                  </span>
                  <button
                    type="button"
                    class="icon-btn saved-feed-remove"
                    aria-label={`取消收藏 ${idol?.name || post.authorName || "这条动态"}`}
                    onClick={() => removeSavedFeedPost(post.id)}
                  >
                    <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </header>

                <button
                  type="button"
                  class="saved-feed-text"
                  aria-expanded={expanded ? "true" : "false"}
                  onClick={() => setExpandedId(expanded ? "" : post.id)}
                >
                  <span class={expanded ? "is-expanded" : ""}>{post.textContent}</span>
                  <span class="saved-feed-expand">{expanded ? "收起" : "展开全文"}</span>
                </button>

                {post.media.length > 0 ? (
                  <div class={`saved-feed-media${post.media.length > 1 ? " is-grid" : ""}`}>
                    {post.media.slice(0, 2).map((media, index) => (
                      <span key={`${post.id}-media-${index}`} class="saved-feed-media-item">
                        <FeedMedia
                          media={media}
                          platform={post.platform}
                          idolName={idol?.name || post.authorName || "偶像"}
                          inlineVideo
                        />
                      </span>
                    ))}
                    {post.media.length > 2 ? (
                      <span class="saved-feed-media-more">+{post.media.length - 2}</span>
                    ) : null}
                  </div>
                ) : null}

                <footer class="saved-feed-foot">
                  {post.hashtags.length > 0 ? (
                    <span class="saved-feed-tags">
                      {post.hashtags.slice(0, 3).map((tag) => `#${tag}`).join("  ")}
                    </span>
                  ) : (
                    <span class="saved-feed-tags">{post.locationLabel || "营业记录"}</span>
                  )}
                  {originalUrl ? (
                    <a
                      class="saved-feed-origin"
                      href={originalUrl}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                    >
                      原帖
                      <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  ) : null}
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
