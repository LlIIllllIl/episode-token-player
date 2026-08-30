import { H as Hls } from "../vendor/hls-1.6.16.esm.js";

export const HLS_CONSTRUCTOR = Hls;

export const HLS_BUFFER_CONFIG = Object.freeze({
  enableWorker: true,
  lowLatencyMode: false,
  backBufferLength: 30,
  maxBufferLength: 120,
  maxMaxBufferLength: 120,
  maxBufferSize: 128 * 1024 * 1024,
  maxBufferHole: 0.5,
});

const HLS_URL_PATTERN = /\.m3u8(?:$|[?#])/i;

export function isHlsUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) {
    return false;
  }

  try {
    // 相对路径（如 /live/index.m3u8）必须以当前页面为基准解析；
    // 无 location 的环境退化为直接对原串做扩展名判定。
    const url = new URL(rawUrl, globalThis.location?.href);
    return HLS_URL_PATTERN.test(url.pathname + url.search);
  } catch {
    return HLS_URL_PATTERN.test(rawUrl);
  }
}

function extractWrappedMediaUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const candidate = url.searchParams.get("url") || "";
    return isHlsUrl(candidate) ? candidate : "";
  } catch {
    return "";
  }
}

export function getHlsMediaUrl(episode = {}) {
  const candidates = [episode.mediaUrl, extractWrappedMediaUrl(episode.url), episode.url];
  return candidates.find((candidate) => isHlsUrl(candidate)) || "";
}
