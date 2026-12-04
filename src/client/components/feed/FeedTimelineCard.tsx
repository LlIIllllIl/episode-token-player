import { useState } from "preact/hooks";
import {
  ExternalLink,
  Heart,
  MessageCircle,
  Pin,
  Star,
} from "lucide-preact";
import { findIdol } from "../../stores/idols";
import {
  feedLikeCount,
  feedPostDisplayName,
  formatFeedCount,
  isFeedLiked,
  openFeedChat,
  setFeedQuery,
  toggleFeedLike,
  toggleFeedSaved,
} from "../../stores/feed";
import { isFeedPostSaved } from "../../stores/journal";
import { formatRelativeTime } from "../../utils/time";
import { safeExternalUrl } from "../../utils/url";
import { ImageWithFallback } from "../primitives/ImageWithFallback";
import { PlatformMark, platformLabel } from "../primitives/PlatformMark";
import { FeedMedia } from "./FeedMedia";
import { FeedRichText } from "./FeedRichText";
import type { FeedPlatform, IdolFeedPost } from "../../types";

export interface FeedTimelineCardProps {
  post: IdolFeedPost;
  onOpenMedia: (index: number) => void;
}

function extraHashtags(text: string, hashtags: string[]): string[] {
  const lower = String(text || "").toLowerCase();
  return hashtags.filter((tag) => {
    const clean = String(tag || "").trim().toLowerCase();
    return clean.length > 0 && !lower.includes(`#${clean}`);
  });
}

function hasPlatformInName(name: string, platform: FeedPlatform): boolean {
  const normalized = name.toLowerCase();
  const label = platformLabel(platform).toLowerCase();
  if (label.length > 1) {
    return normalized.includes(label);
  }
  return /(?:^|[\s·•\-/|])x(?:$|[\s·•\-/|])/i.test(normalized);
}

export function FeedTimelineCard({ post, onOpenMedia }: FeedTimelineCardProps) {
  const idol = findIdol(post.idolId);
  const displayName = feedPostDisplayName(post);
  const hasPlatform = hasPlatformInName(displayName, post.platform);
  const [expanded, setExpanded] = useState(false);
  const saved = isFeedPostSaved(post.id);
  const liked = isFeedLiked(post.id);
  const likeCount = feedLikeCount(post);
  const longText = post.textContent.length > 110 || post.textContent.split("\n").length > 5;
  const originalUrl = safeExternalUrl(post.originalUrl);
  const trailingHashtags = extraHashtags(post.textContent, post.hashtags);
  const media = post.media.slice(0, 9);
  const mediaClass = media.length === 1
    ? "is-single"
    : media.length <= 4
      ? "is-grid"
      : "is-gallery";

  return (
    <article
      class={`feed-card${post.isPinned ? " is-pinned" : ""}`}
      style={{ "--feed-accent": idol?.theme.accentColor || "var(--accent-primary)" } as Record<string, string>}
      aria-label={hasPlatform ? `${displayName} 发布的动态` : `${displayName} 在 ${platformLabel(post.platform)} 发布的动态`}
    >
      <header class="feed-card-head">
        <span class="feed-card-avatar" aria-hidden="true">
          <ImageWithFallback
            src={idol?.mascotAvatarUrl || post.authorAvatarUrl}
            alt=""
            fallbackLabel={displayName}
            width={42}
            height={42}
          />
        </span>
        <div class="feed-card-author">
          <strong>{displayName}</strong>
          <span class="feed-card-meta">
            <span class={`feed-platform-tag is-${post.platform}`} aria-hidden={hasPlatform ? "true" : undefined}>
              <PlatformMark platform={post.platform} size={12} />
              {hasPlatform ? null : platformLabel(post.platform)}
            </span>
            {hasPlatform ? null : <span aria-hidden="true">·</span>}
            <span>{formatRelativeTime(post.publishedAt)}</span>
            {post.isPinned ? (
              <span class="feed-pin-tag" title="置顶">
                <Pin size={11} strokeWidth={1.6} aria-hidden="true" />
                <span class="visually-hidden">置顶</span>
              </span>
            ) : null}
          </span>
        </div>
        {originalUrl ? (
          <a
            class="feed-external-link"
            href={originalUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            aria-label="打开原帖"
            title="打开原帖"
          >
            <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />
          </a>
        ) : null}
      </header>

      <div class="feed-card-body">
        <FeedRichText
          text={post.textContent}
          class={`feed-card-text${longText && !expanded ? " is-clamped" : ""}`}
          onTagClick={setFeedQuery}
        />
        {longText ? (
          <button
            type="button"
            class="feed-text-toggle"
            aria-expanded={expanded ? "true" : "false"}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? "收起" : "展开全文"}
          </button>
        ) : null}

        {trailingHashtags.length > 0 ? (
          <div class="feed-hashtags" aria-label="话题标签">
            {trailingHashtags.slice(0, 6).map((tag) => (
              <button
                key={tag}
                type="button"
                class="feed-hashtag"
                onClick={() => setFeedQuery(tag)}
              >
                #{tag}
              </button>
            ))}
          </div>
        ) : null}

        {media.length > 0 ? (
          <div class={`feed-media-grid ${mediaClass}`}>
            {media.map((item, index) => (
              <FeedMedia
                key={`${post.id}-media-${index}`}
                media={item}
                platform={post.platform}
                idolName={displayName}
                inlineVideo
                videoKey={`${post.id}-media-${index}`}
                onClick={() => onOpenMedia(index)}
              />
            ))}
          </div>
        ) : null}

        {post.locationLabel ? (
          <p class="feed-location">{post.locationLabel}</p>
        ) : null}
      </div>

      <footer class="feed-card-actions">
        <button
          type="button"
          class={`feed-action-btn${liked ? " is-active is-liked" : ""}`}
          aria-pressed={liked ? "true" : "false"}
          aria-label={liked ? "取消点赞" : "点赞这条动态"}
          onClick={() => toggleFeedLike(post)}
        >
          <Heart
            size={17}
            strokeWidth={1.5}
            fill={liked ? "currentColor" : "none"}
            aria-hidden="true"
          />
          {likeCount !== null ? <span class="numeric">{formatFeedCount(likeCount)}</span> : <span>点赞</span>}
        </button>
        <button
          type="button"
          class={`feed-action-btn${saved ? " is-active is-saved" : ""}`}
          aria-pressed={saved ? "true" : "false"}
          aria-label={saved ? "取消收藏这条动态" : "收藏这条动态进手账"}
          onClick={() => toggleFeedSaved(post)}
        >
          <Star size={17} strokeWidth={1.5} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
          <span>{saved ? "已收藏" : "收藏"}</span>
        </button>
        <button
          type="button"
          class="feed-action-btn"
          aria-label="找 AI 应援搭子聊这条动态"
          onClick={() => openFeedChat(post)}
        >
          <MessageCircle size={17} strokeWidth={1.5} aria-hidden="true" />
          <span>找 TA 聊</span>
        </button>
        {originalUrl ? (
          <a
            class="feed-action-btn"
            href={originalUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            aria-label="打开原帖分享"
          >
            <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>原帖</span>
          </a>
        ) : null}
      </footer>
    </article>
  );
}
