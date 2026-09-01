// HLS 地址判定是纯字符串工具，不依赖 hls.js。单独成模块后，搜索页与选集
// 渲染可以只导入这里，不会把 522KB 的 hls.js 拖进首屏解析。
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
