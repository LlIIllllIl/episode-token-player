import { ExternalLink, MessageCircle, Pin, Star } from "lucide-preact";
import { findIdol } from "../../stores/idols";
import { feedPostDisplayName, openFeedChat, toggleFeedSaved } from "../../stores/feed";
import { isFeedPostSaved } from "../../stores/journal";
import { plainFeedSummary } from "../../services/feedRichText";
import { formatRelativeTime } from "../../utils/time";
import { safeExternalUrl } from "../../utils/url";
import { PlatformMark, platformLabel } from "../primitives/PlatformMark";
import { FeedMedia } from "./FeedMedia";
import type { IdolFeedPost } from "../../types";

export interface FeedLookbookCardProps {
  post: IdolFeedPost;
  onOpen: () => void;
}

export function FeedLookbookCard({ post, onOpen }: FeedLookbookCardProps) {
  const idol = findIdol(post.idolId);
  const displayName = feedPostDisplayName(post);
  const saved = isFeedPostSaved(post.id);
  const cover = post.media[0];
  const videoUrl = cover?.type === "video" ? safeExternalUrl(cover.url) : "";
  const videoLabel = cover?.provider === "youtube"
    ? "去 YouTube 观看"
    : cover?.provider === "bilibili"
      ? "去 B站观看"
      : post.platform === "weibo"
        ? "去微博观看"
        : "打开视频";

  return (
    <article
      class={`feed-lookbook-card${post.media.length > 0 ? " has-media" : " is-quote"}`}
      style={{ "--feed-accent": idol?.theme.accentColor || "var(--accent-primary)" } as Record<string, string>}
    >
      <button
        type="button"
        class="feed-lookbook-open"
        aria-label={`打开 ${displayName} 的画报动态`}
        onClick={onOpen}
      >
        {cover ? (
          <span class="feed-lookbook-visual">
            <FeedMedia
              media={cover}
              platform={post.platform}
              idolName={displayName}
              interactive={false}
              eager={false}
            />
            <span class="feed-lookbook-platform">
              <PlatformMark platform={post.platform} size={14} />
            </span>
          </span>
        ) : (
          <span class="feed-lookbook-quote-mark" aria-hidden="true">“</span>
        )}
        <span class="feed-lookbook-copy">
          <span class="feed-lookbook-text">{plainFeedSummary(post.textContent)}</span>
          <span class="feed-lookbook-meta">
            <span>{displayName}</span>
            <span>{platformLabel(post.platform)}</span>
          </span>
        </span>
        <span class="feed-lookbook-stamp" aria-hidden="true">
          {post.isPinned ? <Pin size={12} strokeWidth={1.5} /> : null}
          {formatRelativeTime(post.publishedAt)}
        </span>
      </button>

      <footer class="feed-lookbook-actions">
        <button
          type="button"
          class={`feed-lookbook-action${saved ? " is-active" : ""}`}
          aria-label={saved ? "取消收藏这条画报" : "收藏这条画报到手账"}
          aria-pressed={saved ? "true" : "false"}
          onClick={() => toggleFeedSaved(post)}
        >
          <Star size={15} strokeWidth={1.5} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
        </button>
        <button
          type="button"
          class="feed-lookbook-action"
          aria-label="找 AI 聊这条画报"
          onClick={() => openFeedChat(post)}
        >
          <MessageCircle size={15} strokeWidth={1.5} aria-hidden="true" />
        </button>
        {videoUrl ? (
          <a
            class="feed-lookbook-watch"
            href={videoUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
          >
            {videoLabel}
            <ExternalLink size={12} strokeWidth={1.5} aria-hidden="true" />
          </a>
        ) : null}
        {post.hashtags[0] ? <span class="feed-lookbook-hashtag">#{post.hashtags[0]}</span> : null}
      </footer>
    </article>
  );
}
