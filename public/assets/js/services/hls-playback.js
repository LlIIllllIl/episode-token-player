import { H as Hls } from "../vendor/hls-1.6.16.esm.js";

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

export function destroyHlsPlayback(video) {
  const hls = video?.__episodeHls;

  if (!hls) {
    return;
  }

  hls.destroy();
  delete video.__episodeHls;
}

function playWhenAllowed(video) {
  video.play().catch(() => {
    // 浏览器可能阻止自动播放，用户点击播放后仍可正常继续。
  });
}

export function attachHlsPlayback(video, url, { autoplay = false, onError } = {}) {
  destroyHlsPlayback(video);
  video.preload = "auto";

  if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = url;
    video.load();
    if (autoplay) {
      playWhenAllowed(video);
    }
    return { type: "native" };
  }

  if (!Hls.isSupported()) {
    onError?.(new Error("当前浏览器不支持 HLS 播放"));
    return null;
  }

  let networkRecoveryCount = 0;
  let mediaRecoveryCount = 0;
  const hls = new Hls(HLS_BUFFER_CONFIG);
  video.__episodeHls = hls;

  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (!data?.fatal) {
      return;
    }

    if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveryCount < 1) {
      networkRecoveryCount += 1;
      hls.startLoad();
      return;
    }

    if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveryCount < 1) {
      mediaRecoveryCount += 1;
      hls.recoverMediaError();
      return;
    }

    destroyHlsPlayback(video);
    onError?.(new Error(`HLS 播放失败：${data.details || "未知错误"}`));
  });

  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    if (autoplay) {
      playWhenAllowed(video);
    }
  });

  hls.loadSource(url);
  hls.attachMedia(video);
  return { type: "hls", hls };
}
