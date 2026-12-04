import { createPortal } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Heart,
  MessageCircle,
  Star,
  X,
} from "lucide-preact";
import {
  isImageLoaded,
  preloadFeedLightboxNeighbors,
  resolveFeedImagePlan,
} from "../../services/feedMediaPreload";
import { acquireScrollLock } from "../../services/scrollLock";
import { findIdol } from "../../stores/idols";
import {
  feedLikeCount,
  feedPostDisplayName,
  formatFeedCount,
  isFeedLiked,
  openFeedChat,
  setActiveFeedVideo,
  toggleFeedLike,
  toggleFeedSaved,
} from "../../stores/feed";
import { isFeedPostSaved } from "../../stores/journal";
import { formatRelativeTime } from "../../utils/time";
import { safeExternalUrl } from "../../utils/url";
import { PlatformMark, platformLabel } from "../primitives/PlatformMark";
import { FeedMedia } from "./FeedMedia";
import { FeedRichText } from "./FeedRichText";
import type { FeedPlatform, IdolFeedPost } from "../../types";

export interface MediaLightboxProps {
  post: IdolFeedPost;
  startIndex: number;
  onClose: () => void;
}

const NEIGHBOR_PRELOAD_FALLBACK_MS = 500;

function hasPlatformInName(name: string, platform: FeedPlatform): boolean {
  const normalized = name.toLowerCase();
  const label = platformLabel(platform).toLowerCase();
  if (label.length > 1) {
    return normalized.includes(label);
  }
  return /(?:^|[\s·•\-/|])x(?:$|[\s·•\-/|])/i.test(normalized);
}

export function MediaLightbox({ post, startIndex, onClose }: MediaLightboxProps) {
  const [index, setIndex] = useState(startIndex);
  const [originalRequested, setOriginalRequested] = useState<Record<string, boolean>>({});
  const [readySrc, setReadySrc] = useState("");
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const idol = findIdol(post.idolId);
  const displayName = feedPostDisplayName(post);
  const hasPlatform = hasPlatformInName(displayName, post.platform);
  const media = post.media;
  const safeIndex = Math.max(0, Math.min(index, Math.max(0, media.length - 1)));
  const current = media[safeIndex] || null;
  const forceOriginal = Boolean(current?.url && originalRequested[current.url]);
  const currentPlan = current
    ? resolveFeedImagePlan(current, { preferFullRes: true, forceOriginal })
    : null;
  const currentReady = Boolean(
    currentPlan?.primarySrc && (
      readySrc === currentPlan.primarySrc || isImageLoaded(currentPlan.primarySrc)
    ),
  );
  const isOriginalLoaded = Boolean(
    currentPlan?.originalSrc && (
      readySrc === currentPlan.originalSrc || isImageLoaded(currentPlan.originalSrc)
    ),
  );
  const isOriginalLoading = Boolean(
    currentPlan?.hasOriginalUpgrade && currentPlan.usingOriginal && !isOriginalLoaded,
  );
  const saved = isFeedPostSaved(post.id);
  const liked = isFeedLiked(post.id);
  const likeCount = feedLikeCount(post);
  const originalUrl = safeExternalUrl(post.originalUrl);
  const lowerText = String(post.textContent || "").toLowerCase();
  const trailingHashtags = post.hashtags.filter((tag) => {
    const clean = String(tag || "").trim().toLowerCase();
    return clean.length > 0 && !lowerText.includes(`#${clean}`);
  });

  useEffect(() => {
    setIndex(Math.max(0, Math.min(startIndex, Math.max(0, media.length - 1))));
    setOriginalRequested({});
    setReadySrc("");
  }, [post.id, startIndex, media.length]);

  useEffect(() => {
    // 打开画报时收起时间轴内联播放器，避免 iframe 与 Lightbox 视频双重播放。
    setActiveFeedVideo(null);
  }, []);

  useEffect(() => {
    if (media.length <= 1) {
      return;
    }
    // 当前图就绪后立刻预加载相邻图（含下下张）；若当前图仍在拉取，则延迟一小段再启动
    // 预加载，确保小带宽环境下当前视图始终独占最高优先级。
    if (currentReady) {
      preloadFeedLightboxNeighbors(media, safeIndex, { includeSecondNext: true });
      return;
    }
    const timer = window.setTimeout(() => {
      preloadFeedLightboxNeighbors(media, safeIndex, { includeSecondNext: false });
    }, NEIGHBOR_PRELOAD_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [post.id, media, safeIndex, currentReady]);

  const handleImageReady = useCallback((loadedUrl: string) => {
    setReadySrc(loadedUrl);
    if (current?.url && originalRequested[current.url] && loadedUrl !== current.url) {
      // 原图拉取失败并回退到中大图/缩略图时，收起「原图加载中」状态，允许再次点击重试。
      setOriginalRequested((prev) => {
        if (!prev[current.url]) {
          return prev;
        }
        const next = { ...prev };
        delete next[current.url];
        return next;
      });
    }
  }, [current?.url, originalRequested]);

  useEffect(() => {
    const unlock = acquireScrollLock();
    closeRef.current?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowLeft" && media.length > 1) {
        event.preventDefault();
        setIndex((currentIndex) => (currentIndex - 1 + media.length) % media.length);
      } else if (event.key === "ArrowRight" && media.length > 1) {
        event.preventDefault();
        setIndex((currentIndex) => (currentIndex + 1) % media.length);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      unlock();
    };
  }, [media.length, onClose]);

  const layer = (
    <div class="feed-lightbox" role="dialog" aria-modal="true" aria-label="动态画报大图">
      <button type="button" class="feed-lightbox-scrim" aria-label="关闭大图" onClick={onClose} />
      <section
        class="feed-lightbox-panel"
        style={{ "--feed-accent": idol?.theme.accentColor || "var(--accent-primary)" } as Record<string, string>}
      >
        <header class="feed-lightbox-head">
          <span class={`feed-platform-tag is-${post.platform}`} aria-hidden="true">
            <PlatformMark platform={post.platform} size={14} />
          </span>
          <span class="feed-lightbox-title">{displayName}</span>
          <span class="feed-lightbox-time">
            {hasPlatform ? null : `${platformLabel(post.platform)} · `}
            {formatRelativeTime(post.publishedAt)}
          </span>
          <button
            ref={closeRef}
            type="button"
            class="icon-btn is-bordered feed-lightbox-close"
            aria-label="关闭大图"
            onClick={onClose}
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>

        <div class="feed-lightbox-stage">
          {current ? (
            <FeedMedia
              key={`${post.id}-${safeIndex}`}
              media={current}
              platform={post.platform}
              idolName={displayName}
              class="is-lightbox"
              eager
              preferFullRes
              forceOriginal={forceOriginal}
              onImageReady={handleImageReady}
              autoPlayVideo
              alt={current.alt || `${displayName}画报`}
            />
          ) : (
            <div class="feed-lightbox-quote">
              <span aria-hidden="true">“</span>
              <FeedRichText text={post.textContent} class="feed-lightbox-quote-text" />
            </div>
          )}
          {media.length > 1 ? (
            <>
              <button
                type="button"
                class="feed-lightbox-nav is-prev"
                aria-label="上一张"
                onClick={() => setIndex((value) => (value - 1 + media.length) % media.length)}
              >
                <ChevronLeft size={20} strokeWidth={1.5} aria-hidden="true" />
              </button>
              <button
                type="button"
                class="feed-lightbox-nav is-next"
                aria-label="下一张"
                onClick={() => setIndex((value) => (value + 1) % media.length)}
              >
                <ChevronRight size={20} strokeWidth={1.5} aria-hidden="true" />
              </button>
              <span class="feed-lightbox-count numeric" aria-live="polite">
                {safeIndex + 1} / {media.length}
              </span>
            </>
          ) : null}
          {current && current.type !== "video" && currentPlan?.hasOriginalUpgrade ? (
            isOriginalLoaded ? (
              <span class="feed-lightbox-original is-done" aria-live="polite">
                已载入原图
              </span>
            ) : isOriginalLoading ? (
              <span class="feed-lightbox-original is-loading" role="status" aria-live="polite">
                <span class="spinner" aria-hidden="true" />
                原图加载中…
              </span>
            ) : (
              <button
                type="button"
                class="feed-lightbox-original"
                aria-label="查看原图"
                onClick={() => {
                  if (!current.url) {
                    return;
                  }
                  setOriginalRequested((prev) => ({ ...prev, [current.url]: true }));
                }}
              >
                查看原图
              </button>
            )
          ) : null}
        </div>

        <div class="feed-lightbox-copy">
          <FeedRichText text={post.textContent} class="feed-lightbox-text" />
          {trailingHashtags.length > 0 ? (
            <p class="feed-lightbox-hashtags">{trailingHashtags.map((tag) => `#${tag}`).join("  ")}</p>
          ) : null}
          {post.locationLabel ? <p class="feed-lightbox-location">{post.locationLabel}</p> : null}

          <div class="feed-lightbox-actions">
            <button
              type="button"
              class={`feed-action-btn${liked ? " is-active is-liked" : ""}`}
              aria-pressed={liked ? "true" : "false"}
              aria-label={liked ? "取消点赞" : "点赞这条动态"}
              onClick={() => toggleFeedLike(post)}
            >
              <Heart size={17} strokeWidth={1.5} fill={liked ? "currentColor" : "none"} aria-hidden="true" />
              <span>{likeCount !== null ? formatFeedCount(likeCount) : "点赞"}</span>
            </button>
            <button
              type="button"
              class={`feed-action-btn${saved ? " is-active is-saved" : ""}`}
              aria-pressed={saved ? "true" : "false"}
              aria-label={saved ? "取消收藏" : "收藏进手账"}
              onClick={() => toggleFeedSaved(post)}
            >
              <Star size={17} strokeWidth={1.5} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
              <span>{saved ? "已收藏" : "收藏"}</span>
            </button>
            <button
              type="button"
              class="feed-action-btn"
              aria-label="找 AI 聊这条动态"
              onClick={() => {
                onClose();
                openFeedChat(post);
              }}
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
                aria-label="打开原帖"
              >
                <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>原帖</span>
              </a>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );

  return typeof document === "undefined" ? layer : createPortal(layer, document.body);
}
