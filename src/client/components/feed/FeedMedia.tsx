import { useEffect, useState } from "preact/hooks";
import { ExternalLink, Play, X } from "lucide-preact";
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

/** 动态图片 / 视频：首屏只加载封面，点击后才创建 iframe 或 video 播放器。 */
export function FeedMedia({
  media,
  platform,
  idolName,
  class: className,
  onClick,
  alt,
  eager = false,
  inlineVideo = false,
  videoKey,
  interactive = true,
  autoPlayVideo = false,
}: FeedMediaProps) {
  const isVideo = media.type === "video";
  const coverSrc = String(media.thumbUrl || (isVideo ? "" : media.url) || "").trim();
  const [failed, setFailed] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [playing, setPlaying] = useState(autoPlayVideo);
  const keyedVideo = inlineVideo && Boolean(videoKey);

  useEffect(() => {
    setFailed(false);
    setVideoError(false);
    setPlaying(autoPlayVideo);
  }, [coverSrc, media.url, media.streamUrl, autoPlayVideo]);

  const classes = ["feed-media", className || ""].filter(Boolean).join(" ");
  const label = alt || media.alt || `${idolName} 的动态配图`;

  if (!isVideo) {
    if (!coverSrc || failed) {
      return (
        <span
          class={`${classes} is-fallback`}
          role="img"
          aria-label={`${idolName} 动态媒体加载失败，占位引语卡`}
        >
          <span class="feed-media-fallback-mark" aria-hidden="true">
            <PlatformMark platform={platform} size={18} />
          </span>
          <strong>{idolName}</strong>
          <small>媒体暂时没连上 · 去原帖看看</small>
        </span>
      );
    }

    const image = (
      <img
        class={classes}
        src={coverSrc}
        alt={label}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => setFailed(true)}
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
    <span class={`feed-video-cover${coverSrc && !failed ? "" : " is-fallback"}`}>
      {coverSrc && !failed ? (
        <img
          class="feed-video-poster"
          src={coverSrc}
          alt={label}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <span class="feed-video-fallback" role="img" aria-label={`${idolName} 的视频封面暂缺`}>
          <PlatformMark platform={badgePlatform} size={22} />
          <small>{idolName} 的视频</small>
        </span>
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
              <strong>站内播放暂时不可用</strong>
              <small>视频流可能已过期，可点击下方按钮前往原平台观看</small>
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

  const coverContent = (
    <>
      {cover}
      {!inlineVideo && canPlayInline ? (
        <span class="feed-video-hint">点按播放</span>
      ) : null}
    </>
  );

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
          {coverContent}
        </button>
      ) : externalUrl ? (
        <a
          class="feed-video-open"
          href={externalUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-label={`去 ${providerLabel(media.provider, badgePlatform)} 观看 ${label}`}
        >
          {coverContent}
        </a>
      ) : (
        coverContent
      )}
      {externalLink}
    </span>
  );
}
