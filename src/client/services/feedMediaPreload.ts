import type { FeedMedia } from "../types";

export const MAX_LOADED_IMAGE_URLS = 320;
export const MAX_PRELOADED_IMAGES = 24;

export interface FeedImagePlan {
  /** 按优先级排序的图片候选地址；首项失败时自动向后降级。 */
  candidates: string[];
  /** 首选目标地址。 */
  primarySrc: string;
  /** 目标原图尚未就绪时用于垫底的已缓存缩略图，避免切图黑屏闪烁。 */
  placeholderSrc: string;
}

// 记录当前会话中已经加载完成的图片 URL（LRU 顺序），用于切图时零等待直出。
const loadedImageUrls = new Set<string>();
// 持有最近预加载的 Image 实例引用，防止浏览器在用户翻页前过早回收解码位图。
const preloadedImages = new Map<string, HTMLImageElement>();

function uniqueUrls(values: string[]): string[] {
  const out: string[] = [];
  for (const raw of values) {
    const value = String(raw || "").trim();
    if (value && !out.includes(value)) {
      out.push(value);
    }
  }
  return out;
}

export function markImageLoaded(src: string): void {
  const key = String(src || "").trim();
  if (!key) {
    return;
  }
  loadedImageUrls.delete(key);
  loadedImageUrls.add(key);
  while (loadedImageUrls.size > MAX_LOADED_IMAGE_URLS) {
    const oldest = loadedImageUrls.values().next().value;
    if (typeof oldest !== "string") {
      break;
    }
    loadedImageUrls.delete(oldest);
  }
}

export function isImageLoaded(src: string): boolean {
  const key = String(src || "").trim();
  return Boolean(key && loadedImageUrls.has(key));
}

export function resolveFeedImagePlan(
  media: FeedMedia,
  { preferFullRes = false } = {},
): FeedImagePlan {
  const isVideo = media.type === "video";
  const thumbSrc = String(media.thumbUrl || "").trim();
  const fullSrc = isVideo ? "" : String(media.url || "").trim();

  if (isVideo) {
    const candidates = thumbSrc ? [thumbSrc] : [];
    return {
      candidates,
      primarySrc: candidates[0] || "",
      placeholderSrc: "",
    };
  }

  if (preferFullRes) {
    const candidates = uniqueUrls([fullSrc, thumbSrc]);
    const primarySrc = candidates[0] || "";
    // 只把已经在本会话加载完成的缩略图拿来垫底，避免在未加载过缩略图的画报场景里
    // 同时发缩略图 + 原图双请求抢占带宽。
    const placeholderSrc = thumbSrc && thumbSrc !== primarySrc && isImageLoaded(thumbSrc)
      ? thumbSrc
      : "";
    return {
      candidates,
      primarySrc,
      placeholderSrc,
    };
  }

  const candidates = uniqueUrls([thumbSrc, fullSrc]);
  return {
    candidates,
    primarySrc: candidates[0] || "",
    placeholderSrc: "",
  };
}

export function preloadImage(src: string): boolean {
  const key = String(src || "").trim();
  if (!key || typeof Image === "undefined") {
    return false;
  }
  const existing = preloadedImages.get(key);
  if (existing) {
    preloadedImages.delete(key);
    preloadedImages.set(key, existing);
    return false;
  }
  if (loadedImageUrls.has(key)) {
    return false;
  }

  const image = new Image();
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.onload = () => {
    markImageLoaded(key);
    if (typeof image.decode === "function") {
      void image.decode().catch(() => {});
    }
  };
  image.onerror = () => {
    if (preloadedImages.get(key) === image) {
      preloadedImages.delete(key);
    }
  };
  image.src = key;

  preloadedImages.set(key, image);
  while (preloadedImages.size > MAX_PRELOADED_IMAGES) {
    const oldest = preloadedImages.keys().next().value;
    if (typeof oldest !== "string") {
      break;
    }
    preloadedImages.delete(oldest);
  }
  return true;
}

export function getLightboxNeighborIndexes(
  length: number,
  currentIndex: number,
  includeSecondNext = false,
): number[] {
  if (!Number.isSafeInteger(length) || length <= 1) {
    return [];
  }
  const safeCurrent = ((currentIndex % length) + length) % length;
  const next = (safeCurrent + 1) % length;
  const prev = (safeCurrent - 1 + length) % length;
  const result = [next];
  if (prev !== next) {
    result.push(prev);
  }
  if (includeSecondNext && length > 3) {
    const next2 = (safeCurrent + 2) % length;
    if (next2 !== safeCurrent && !result.includes(next2)) {
      result.push(next2);
    }
  }
  return result;
}

export function preloadFeedLightboxNeighbors(
  mediaList: FeedMedia[],
  currentIndex: number,
  { includeSecondNext = false } = {},
): string[] {
  if (!Array.isArray(mediaList) || mediaList.length <= 1) {
    return [];
  }
  const indexes = getLightboxNeighborIndexes(mediaList.length, currentIndex, includeSecondNext);
  const queued: string[] = [];
  for (const neighborIndex of indexes) {
    const item = mediaList[neighborIndex];
    if (!item) {
      continue;
    }
    const plan = resolveFeedImagePlan(item, { preferFullRes: true });
    if (!plan.primarySrc) {
      continue;
    }
    queued.push(plan.primarySrc);
    preloadImage(plan.primarySrc);
  }
  return queued;
}

export function getPreloadedImageCount(): number {
  return preloadedImages.size;
}

export function resetFeedMediaPreloadCache(): void {
  loadedImageUrls.clear();
  preloadedImages.clear();
}
