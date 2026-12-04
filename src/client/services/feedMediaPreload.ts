import type { FeedMedia } from "../types";

export const MAX_LOADED_IMAGE_URLS = 320;
export const MAX_PRELOADED_IMAGES = 24;

export interface FeedImagePlan {
  /** 按优先级排序的图片候选地址；首项失败时自动向后降级。 */
  candidates: string[];
  /** 首选目标地址。 */
  primarySrc: string;
  /** 目标图尚未就绪时用于垫底的低清/中清占位图，避免切图黑屏闪烁。 */
  placeholderSrc: string;
  /** 原始高分辨率地址（用于「查看原图」按需升级）。 */
  originalSrc: string;
  /** 是否存在比灯箱默认档更高清的原图可供按需加载。 */
  hasOriginalUpgrade: boolean;
  /** 当前计划是否已经指向原图档。 */
  usingOriginal: boolean;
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
  { preferFullRes = false, forceOriginal = false } = {},
): FeedImagePlan {
  const isVideo = media.type === "video";
  const thumbSrc = String(media.thumbUrl || "").trim();
  const mediumSrc = isVideo ? "" : String(media.mediumUrl || "").trim();
  const fullSrc = isVideo ? "" : String(media.url || "").trim();

  if (isVideo) {
    const candidates = thumbSrc ? [thumbSrc] : [];
    return {
      candidates,
      primarySrc: candidates[0] || "",
      placeholderSrc: "",
      originalSrc: "",
      hasOriginalUpgrade: false,
      usingOriginal: false,
    };
  }

  const hasDistinctOriginal = Boolean(mediumSrc && fullSrc && mediumSrc !== fullSrc);

  if (preferFullRes) {
    // 显式点击「查看原图」或本会话中已完整载入过该原图时，直接走原图档。
    const useOriginal = !hasDistinctOriginal || forceOriginal || isImageLoaded(fullSrc);
    const candidates = useOriginal
      ? uniqueUrls([fullSrc, mediumSrc, thumbSrc])
      : uniqueUrls([mediumSrc, fullSrc, thumbSrc]);
    const primarySrc = candidates[0] || "";

    // 只把已经在本会话加载完成的低清/中清图拿来垫底，避免在未加载过缩略图的画报场景里
    // 同时发缩略图 + 大图双请求抢占小带宽服务器。
    let placeholderSrc = "";
    if (useOriginal && hasDistinctOriginal) {
      if (isImageLoaded(mediumSrc)) {
        placeholderSrc = mediumSrc;
      } else if (isImageLoaded(thumbSrc)) {
        placeholderSrc = thumbSrc;
      }
    } else if (thumbSrc && thumbSrc !== primarySrc && isImageLoaded(thumbSrc)) {
      placeholderSrc = thumbSrc;
    }

    if (placeholderSrc === primarySrc) {
      placeholderSrc = "";
    }

    return {
      candidates,
      primarySrc,
      placeholderSrc,
      originalSrc: fullSrc,
      hasOriginalUpgrade: hasDistinctOriginal,
      usingOriginal: useOriginal,
    };
  }

  const candidates = uniqueUrls([thumbSrc, mediumSrc, fullSrc]);
  return {
    candidates,
    primarySrc: candidates[0] || "",
    placeholderSrc: "",
    originalSrc: fullSrc,
    hasOriginalUpgrade: hasDistinctOriginal,
    usingOriginal: !thumbSrc && !mediumSrc && Boolean(fullSrc),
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
