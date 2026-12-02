/**
 * HLS 地址判定是纯字符串工具，不依赖 hls.js。
 * 播放页只在真正需要播放时动态导入 hls.js，因此任何静态引用都必须保持零依赖。
 */

const HLS_URL_PATTERN = /\.m3u8(?:$|[?#])/i;
const DIRECT_VIDEO_PATTERN = /\.(m3u8|mp4|webm|mov|ogv|ogg)(?:$|[?#])/i;

export interface EpisodeMediaSource {
  mediaUrl?: string;
  url?: string;
}

function parseUrl(rawUrl: unknown): URL | null {
  if (typeof rawUrl !== "string" || !rawUrl) {
    return null;
  }
  try {
    // 相对路径必须以当前页面为基准解析；没有 location 的环境退化为原串判定。
    return new URL(rawUrl, globalThis.location?.href);
  } catch {
    return null;
  }
}

export function isHlsUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== "string" || !rawUrl) {
    return false;
  }
  const parsed = parseUrl(rawUrl);
  return parsed
    ? HLS_URL_PATTERN.test(parsed.pathname + parsed.search)
    : HLS_URL_PATTERN.test(rawUrl);
}

function extractWrappedMediaUrl(rawUrl: unknown): string {
  const parsed = parseUrl(rawUrl);
  const candidate = parsed?.searchParams.get("url") || "";
  return isHlsUrl(candidate) ? candidate : "";
}

/** 依次从 mediaUrl、包装 URL 的 ?url=、url 提取真实 HLS 地址。 */
export function getHlsMediaUrl(episode: EpisodeMediaSource = {}): string {
  const candidates = [
    episode.mediaUrl,
    extractWrappedMediaUrl(episode.url),
    episode.url,
  ];
  return candidates.find((candidate) => isHlsUrl(candidate)) || "";
}

/** 可交给 <video> 直接播放的直链（含 HLS）；其余一律交给 iframe 回退。 */
export function isDirectPlayableVideo(rawUrl: unknown): boolean {
  if (typeof rawUrl !== "string" || !rawUrl) {
    return false;
  }
  const parsed = parseUrl(rawUrl);
  return parsed
    ? DIRECT_VIDEO_PATTERN.test(parsed.pathname + parsed.search)
    : DIRECT_VIDEO_PATTERN.test(rawUrl);
}
