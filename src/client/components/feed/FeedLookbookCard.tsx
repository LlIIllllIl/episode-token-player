import { ExternalLink, MessageCircle, Pin, Star } from "lucide-preact";
import { findIdol } from "../../stores/idols";
import { feedPostDisplayName, openFeedChat, toggleFeedSaved } from "../../stores/feed";
import { isFeedPostSaved } from "../../stores/journal";
import { plainFeedSummary } from "../../services/feedRichText";
import { formatRelativeTime } from "../../utils/time";
import { safeExternalUrl } from "../../utils/url";
import { PlatformMark, platformLabel } from "../primitives/PlatformMark";
import { FeedMedia } from "./FeedMedia";
import type { FeedPlatform, IdolFeedPost } from "../../types";

export interface FeedLookbookCardProps {
  post: IdolFeedPost;
  onOpen: () => void;
}

function hasPlatformInName(name: string, platform: FeedPlatform): boolean {
  const normalized = name.toLowerCase();
  const label = platformLabel(platform).toLowerCase();
  if (label.length > 1) {
    return normalized.includes(label);
  }
  return /(?:^|[\s·•\-/|])x(?:$|[\s·•\-/|])/i.test(normalized);
}

export function FeedLookbookCard({ post, onOpen }: FeedLookbookCardProps) {
  const idol = findIdol(post.idolId);
  const displayName = feedPostDisplayName(post);
  const hasPlatform = hasPlatformInName(displayName, post.platform);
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
        aria-label={hasPlatform ? `打开 ${displayName} 的画报动态` : `打开 ${displayName} 在 ${platformLabel(post.platform)} 的画报动态`}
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
            {cover.type !== "video" ? (
              <span class="feed-lookbook-platform" aria-hidden="true">
                <PlatformMark platform={post.platform} size={14} />
              </span>
            ) : null}
          </span>
        ) : (
          <span class="feed-lookbook-quote-mark" aria-hidden="true">“</span>
        )}
        <span class="feed-lookbook-copy">
          <span class="feed-lookbook-text">{plainFeedSummary(post.textContent)}</span>
          <span class="feed-lookbook-meta">
            <span class="feed-lookbook-author">
              {!cover ? (
                <span class={`feed-platform-tag is-${post.platform}`} aria-hidden="true">
                  <PlatformMark platform={post.platform} size={12} />
                </span>
              ) : null}
              <span>{displayName}</span>
            </span>
            <span class="feed-lookbook-time">
              {post.isPinned ? <Pin size={11} strokeWidth={1.6} aria-hidden="true" /> : null}
              {formatRelativeTime(post.publishedAt)}
            </span>
          </span>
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
      </footer>
    </article>
  );
}
