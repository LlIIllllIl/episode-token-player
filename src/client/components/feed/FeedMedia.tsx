import { useEffect, useRef, useState } from "preact/hooks";
import { ExternalLink, Play, RefreshCw, X } from "lucide-preact";
import { activeFeedVideoKey, setActiveFeedVideo } from "../../stores/feed";
import {
  isImageLoaded,
  markImageLoaded,
  resolveFeedImagePlan,
} from "../../services/feedMediaPreload";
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
  /** Lightbox 大图模式优先加载中大图（如微博 mw1024）或原图 url，失败时自动降级。 */
  preferFullRes?: boolean;
  /** 用户主动点击「查看原图」时强制优先加载最高清原始地址。 */
  forceOriginal?: boolean;
  /** 目标图完成加载（或直接命中已解码缓存）后回调，供 Lightbox 触发相邻预加载。 */
  onImageReady?: (loadedSrc: string) => void;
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
  forceOriginal = false,
  onImageReady,
  inlineVideo = false,
  videoKey,
  interactive = true,
  autoPlayVideo = false,
}: FeedMediaProps) {
  const isVideo = media.type === "video";
  const plan = resolveFeedImagePlan(media, { preferFullRes, forceOriginal });
  const imageCandidates = plan.candidates;
  const planIdentity = `${plan.primarySrc}|${media.streamUrl || ""}|${preferFullRes ? 1 : 0}|${forceOriginal ? 1 : 0}`;

  const [stateIdentity, setStateIdentity] = useState(planIdentity);
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [autoRetried, setAutoRetried] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loadedSrc, setLoadedSrc] = useState("");
  const [videoError, setVideoError] = useState(false);
  const [playing, setPlaying] = useState(autoPlayVideo);
  const retryTimerRef = useRef<number | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const keyedVideo = inlineVideo && Boolean(videoKey);

  // 切图或切换「查看原图」当帧立刻按新计划从第 0 个候选开始，避免 1 帧旧索引串台。
  const stateFresh = stateIdentity === planIdentity;
  const effectiveCandidateIndex = stateFresh ? candidateIndex : 0;
  const effectiveRetrying = stateFresh ? retrying : false;
  const effectiveFailed = stateFresh ? failed : false;
  const effectiveRetryNonce = stateFresh ? retryNonce : 0;

  useEffect(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setStateIdentity(planIdentity);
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
  }, [planIdentity, autoPlayVideo]);

  const coverSrc = imageCandidates[effectiveCandidateIndex] || "";
  const alreadyCached = Boolean(coverSrc && isImageLoaded(coverSrc));
  const isTargetReady = Boolean(coverSrc) && (alreadyCached || loadedSrc === coverSrc);
  const placeholderSrc = preferFullRes && plan.placeholderSrc && plan.placeholderSrc !== coverSrc
    ? plan.placeholderSrc
    : "";
  const classes = ["feed-media", className || ""].filter(Boolean).join(" ");
  const label = alt || media.alt || `${idolName} 的动态配图`;

  // 若图片已在缓存中同步就绪（含预加载命中或浏览器 HTTP 缓存同步完成），立即通知外层。
  useEffect(() => {
    if (!coverSrc || isVideo || effectiveFailed || effectiveRetrying) {
      return;
    }
    if (isTargetReady) {
      onImageReady?.(coverSrc);
      return;
    }
    const img = imageRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      markImageLoaded(coverSrc);
      setLoadedSrc(coverSrc);
      onImageReady?.(coverSrc);
    }
  }, [coverSrc, effectiveRetryNonce, isVideo, effectiveFailed, effectiveRetrying, isTargetReady, onImageReady]);

  const handleImageLoad = () => {
    if (!coverSrc) {
      return;
    }
    markImageLoaded(coverSrc);
    setLoadedSrc(coverSrc);
    onImageReady?.(coverSrc);
  };

  const handleImageError = () => {
    // 优先切换备用地址（如原图回退到中大图/缩略图），再进行一次短暂自动重试。
    if (effectiveCandidateIndex + 1 < imageCandidates.length) {
      setStateIdentity(planIdentity);
      setCandidateIndex(effectiveCandidateIndex + 1);
      return;
    }
    if (!autoRetried && imageCandidates.length > 0) {
      setStateIdentity(planIdentity);
      setAutoRetried(true);
      setRetrying(true);
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        setRetrying(false);
        setRetryNonce((value) => value + 1);
      }, IMAGE_RETRY_DELAY_MS);
      return;
    }
    setStateIdentity(planIdentity);
    setFailed(true);
  };

  const handleManualRetry = (event: Event) => {
    event.stopPropagation();
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setStateIdentity(planIdentity);
    setCandidateIndex(0);
    setAutoRetried(false);
    setFailed(false);
    setRetrying(false);
    setRetryNonce((value) => value + 1);
  };

  if (!isVideo) {
    if (effectiveRetrying) {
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

    if (!coverSrc || effectiveFailed) {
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

    const image = preferFullRes ? (
      <span class={`feed-media-progressive${isTargetReady ? " is-ready" : " is-loading"}`}>
        {placeholderSrc && !isTargetReady ? (
          <img
            class={`${classes} is-placeholder`}
            src={placeholderSrc}
            alt=""
            aria-hidden="true"
            loading="eager"
            decoding="sync"
            referrerPolicy="no-referrer"
            draggable={false}
          />
        ) : null}
        <img
          ref={imageRef}
          key={`${coverSrc}#${effectiveRetryNonce}`}
          class={`${classes} is-target${isTargetReady ? " is-ready" : " is-pending"}`}
          src={coverSrc}
          alt={label}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "low"}
          decoding={alreadyCached ? "sync" : "async"}
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={handleImageLoad}
          onError={handleImageError}
        />
        {!isTargetReady && !placeholderSrc ? (
          <span class="feed-media-loading-indicator" role="status" aria-label="图片加载中">
            <span class="spinner" aria-hidden="true" />
          </span>
        ) : null}
      </span>
    ) : (
      <img
        ref={imageRef}
        key={`${coverSrc}#${effectiveRetryNonce}`}
        class={classes}
        src={coverSrc}
        alt={label}
        loading={eager ? "eager" : "lazy"}
        fetchPriority={eager ? "high" : "low"}
        decoding={alreadyCached ? "sync" : "async"}
        referrerPolicy="no-referrer"
        draggable={false}
        onLoad={handleImageLoad}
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
    <span class={`feed-video-cover${coverSrc && !effectiveFailed && !effectiveRetrying ? "" : " is-fallback"}`}>
      {coverSrc && !effectiveFailed && !effectiveRetrying ? (
        <img
          key={`${coverSrc}#${effectiveRetryNonce}`}
          class="feed-video-poster"
          src={coverSrc}
          alt={label}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "low"}
          decoding={alreadyCached ? "sync" : "async"}
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={handleImageLoad}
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
              poster={coverSrc && !effectiveFailed ? coverSrc : undefined}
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
