import { useEffect, useRef, useState } from "preact/hooks";
import { ExternalLink, Play, RefreshCw, X } from "lucide-preact";
import { activeFeedVideoKey, setActiveFeedVideo } from "../../stores/feed";
import { PlatformMark, platformLabel } from "../primitives/PlatformMark";
import { safeExternalUrl } from "../../utils/url";
import type { FeedMedia as FeedMediaItem, FeedPlatform, FeedVideoProvider } from "../../types";

export interface FeedMediaProps {
  media: FeedMediaItem;
  platform: FeedPlatform;
  idolName: string;
  class?: string;
  onClick?: () => void;
  alt?: string;
  eager?: boolean;
  /** Lightbox 大图模式优先加载原图 url，失败时再回退到 thumbUrl。 */
  preferFullRes?: boolean;
  /** 时间轴内联播放：点击封面后原位切换播放器。 */
  inlineVideo?: boolean;
  /** 时间轴内联播放的稳定键；传入后由 activeFeedVideoKey 控制单实例互斥。 */
  videoKey?: string;
  /** 画报等外层本身是按钮的场景传 false，只渲染静态封面。 */
  interactive?: boolean;
  /** Lightbox 中直接进入播放器。 */
  autoPlayVideo?: boolean;
}

const YOUTUBE_EMBED_PATTERN = /^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\//i;
const BILIBILI_EMBED_PATTERN = /^https:\/\/player\.bilibili\.com\/player\.html/i;
const SAME_ORIGIN_VIDEO_PROXY_PATTERN = /^\/api\/idol-feed\/video-proxy\?[^\s<>"]+$/i;
const IMAGE_RETRY_DELAY_MS = 1200;

function safeEmbedUrl(value: unknown): string {
  const url = safeExternalUrl(value);
  if (!url) {
    return "";
  }
  return YOUTUBE_EMBED_PATTERN.test(url) || BILIBILI_EMBED_PATTERN.test(url) ? url : "";
}

function safeStreamUrl(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    return "";
  }
  if (SAME_ORIGIN_VIDEO_PROXY_PATTERN.test(raw)) {
    return raw;
  }
  return safeExternalUrl(raw);
}

function videoPlatform(media: FeedMediaItem, fallback: FeedPlatform): FeedPlatform {
  if (media.provider === "youtube" || media.provider === "bilibili") {
    return media.provider;
  }
  return fallback;
}

function providerLabel(provider: FeedVideoProvider | undefined, fallbackPlatform?: FeedPlatform): string {
  if (provider === "youtube") {
    return "YouTube";
  }
  if (provider === "bilibili") {
    return "B站";
  }
  if (fallbackPlatform === "weibo") {
    return "微博";
  }
  return "视频";
}

/** 动态图片 / 视频：首屏只加载轻量封面，点击后才加载大图或创建播放器。 */
export function FeedMedia({
  media,
  platform,
  idolName,
  class: className,
  onClick,
  alt,
  eager = false,
  preferFullRes = false,
  inlineVideo = false,
  videoKey,
  interactive = true,
  autoPlayVideo = false,
}: FeedMediaProps) {
  const isVideo = media.type === "video";
  const thumbSrc = String(media.thumbUrl || "").trim();
  const fullSrc = isVideo ? "" : String(media.url || "").trim();
  const imageCandidates = isVideo
    ? (thumbSrc ? [thumbSrc] : [])
    : preferFullRes
      ? [fullSrc, thumbSrc].filter((value, index, list) => Boolean(value) && list.indexOf(value) === index)
      : [thumbSrc, fullSrc].filter((value, index, list) => Boolean(value) && list.indexOf(value) === index);

  const [candidateIndex, setCandidateIndex] = useState(0);
  const [autoRetried, setAutoRetried] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [failed, setFailed] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [playing, setPlaying] = useState(autoPlayVideo);
  const retryTimerRef = useRef<number | null>(null);
  const keyedVideo = inlineVideo && Boolean(videoKey);

  useEffect(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setCandidateIndex(0);
    setAutoRetried(false);
    setRetrying(false);
    setRetryNonce(0);
    setFailed(false);
    setVideoError(false);
    setPlaying(autoPlayVideo);
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [thumbSrc, fullSrc, media.streamUrl, preferFullRes, autoPlayVideo]);

  const coverSrc = imageCandidates[candidateIndex] || "";
  const classes = ["feed-media", className || ""].filter(Boolean).join(" ");
  const label = alt || media.alt || `${idolName} 的动态配图`;

  const handleImageError = () => {
    // 优先切换备用地址（如缩略图降级/原图回退），再进行一次短暂自动重试。
    if (candidateIndex + 1 < imageCandidates.length) {
      setCandidateIndex((current) => current + 1);
      return;
    }
    if (!autoRetried && imageCandidates.length > 0) {
      setAutoRetried(true);
      setRetrying(true);
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        setRetrying(false);
        setRetryNonce((value) => value + 1);
      }, IMAGE_RETRY_DELAY_MS);
      return;
    }
    setFailed(true);
  };

  const handleManualRetry = (event: Event) => {
    event.stopPropagation();
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setCandidateIndex(0);
    setFailed(false);
    setRetrying(false);
    setRetryNonce((value) => value + 1);
  };

  if (!isVideo) {
    if (retrying) {
      return (
        <span
          class={`${classes} is-fallback`}
          role="img"
          aria-label={`${idolName} 正在重试加载配图`}
        >
          <span class="feed-media-fallback-mark" aria-hidden="true">
            <PlatformMark platform={platform} size={18} />
          </span>
          <small>正在重试…</small>
        </span>
      );
    }

    if (!coverSrc || failed) {
      if (interactive && imageCandidates.length > 0) {
        return (
          <button
            type="button"
            class={`${classes} is-fallback is-retryable`}
            aria-label={`${idolName} 配图加载失败，点击重试`}
            onClick={handleManualRetry}
          >
            <span class="feed-media-fallback-mark" aria-hidden="true">
              <RefreshCw size={16} strokeWidth={1.6} />
            </span>
            <small>加载失败 · 点击重试</small>
          </button>
        );
      }
      return (
        <span
          class={`${classes} is-fallback`}
          role="img"
          aria-label={`${idolName} 配图暂无法显示`}
        >
          <span class="feed-media-fallback-mark" aria-hidden="true">
            <PlatformMark platform={platform} size={18} />
          </span>
          <small>图片暂无法加载</small>
        </span>
      );
    }

    const image = (
      <img
        key={`${coverSrc}#${retryNonce}`}
        class={classes}
        src={coverSrc}
        alt={label}
        loading={eager ? "eager" : "lazy"}
        fetchPriority={eager ? "high" : "low"}
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={false}
        onError={handleImageError}
      />
    );

    if (!onClick) {
      return image;
    }

    return (
      <button
        type="button"
        class="feed-media-button"
        aria-label={`查看 ${label}`}
        onClick={onClick}
      >
        {image}
      </button>
    );
  }

  const embedUrl = safeEmbedUrl(media.embedUrl);
  const externalUrl = safeExternalUrl(media.url);
  const streamUrl = safeStreamUrl(media.streamUrl);
  const playableVideoSrc = streamUrl || (media.provider === "direct" ? externalUrl : "");
  const canPlayInline = Boolean(embedUrl) || Boolean(playableVideoSrc);
  const activeInline = keyedVideo && activeFeedVideoKey.value === videoKey;
  const showPlayer = canPlayInline && (autoPlayVideo || (keyedVideo ? activeInline : playing));
  const badgePlatform = videoPlatform(media, platform);
  const videoClasses = ["feed-video", className || ""].filter(Boolean).join(" ");

  const cover = (
    <span class={`feed-video-cover${coverSrc && !failed && !retrying ? "" : " is-fallback"}`}>
      {coverSrc && !failed && !retrying ? (
        <img
          key={`${coverSrc}#${retryNonce}`}
          class="feed-video-poster"
          src={coverSrc}
          alt={label}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "low"}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={handleImageError}
        />
      ) : (
        <span class="feed-video-fallback" role="img" aria-label={`${idolName} 视频封面暂缺`} />
      )}
      <span class="feed-video-play" aria-hidden="true">
        <Play size={22} strokeWidth={1.6} fill="currentColor" />
      </span>
      <span class="feed-video-badge">
        <PlatformMark platform={badgePlatform} size={12} />
        {platformLabel(badgePlatform)}
      </span>
    </span>
  );

  const externalLabel = media.provider === "youtube"
    ? "去 YouTube 观看"
    : media.provider === "bilibili"
      ? "去 B站观看"
      : badgePlatform === "weibo"
        ? "去微博观看"
        : "打开视频";
  const externalLink = externalUrl ? (
    <a
      class="feed-video-external"
      href={externalUrl}
      target="_blank"
      rel="noopener noreferrer nofollow"
      aria-label={externalLabel}
    >
      <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
      {externalLabel}
    </a>
  ) : null;

  if (!interactive) {
    return (
      <span class={videoClasses} aria-label={`${label}，视频`}>
        {cover}
      </span>
    );
  }

  if (showPlayer) {
    return (
      <span class={`${videoClasses} is-playing`}>
        <span class={`feed-video-frame${embedUrl ? "" : " is-native-video"}`}>
          {embedUrl ? (
            <iframe
              src={embedUrl}
              title={`${idolName} 的视频`}
              loading="lazy"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : videoError ? (
            <span class="feed-video-error" role="status">
              <PlatformMark platform={badgePlatform} size={22} />
              <strong>暂无法在站内播放</strong>
            </span>
          ) : (
            <video
              controls
              autoPlay
              playsInline
              preload="metadata"
              src={playableVideoSrc}
              poster={coverSrc && !failed ? coverSrc : undefined}
              onError={() => setVideoError(true)}
            />
          )}
        </span>
        {!autoPlayVideo ? (
          <button
            type="button"
            class="feed-video-collapse"
            aria-label="收起视频播放器"
            onClick={() => {
              if (keyedVideo) {
                setActiveFeedVideo(null);
              } else {
                setPlaying(false);
              }
            }}
          >
            <X size={14} strokeWidth={1.5} aria-hidden="true" />
            收起播放
          </button>
        ) : null}
        {externalLink}
      </span>
    );
  }

  return (
    <span class={videoClasses}>
      {canPlayInline ? (
        <button
          type="button"
          class="feed-video-open"
          aria-label={inlineVideo ? `播放 ${label}` : `打开 ${label}`}
          onClick={() => {
            if (keyedVideo) {
              setActiveFeedVideo(videoKey || null);
            } else if (inlineVideo || !onClick) {
              setPlaying(true);
            } else {
              onClick();
            }
          }}
        >
          {cover}
        </button>
      ) : externalUrl ? (
        <a
          class="feed-video-open"
          href={externalUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-label={`去 ${providerLabel(media.provider, badgePlatform)} 观看 ${label}`}
        >
          {cover}
        </a>
      ) : (
        cover
      )}
      {externalLink}
    </span>
  );
}
