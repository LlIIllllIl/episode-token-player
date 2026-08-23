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
  try {
    const url = new URL(rawUrl);
    return HLS_URL_PATTERN.test(url.pathname + url.search);
  } catch {
    return false;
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
