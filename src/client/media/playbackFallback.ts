/**
 * 跨播放源兜底：电影天堂 M3U8 失败时切换云播；换源时按集号/标题精确对齐。
 * 纯函数模块，不依赖 DOM 或播放器状态，便于单测覆盖。
 */

const INTERNAL_VOD_DETAIL_ROUTE_PATTERN = /^\/([a-z][a-z0-9_-]{0,31})\/vod\/([1-9]\d*)\.html$/;

export interface FallbackSource {
  sourceId?: string;
  sourceName?: string;
  count?: number;
}

export interface EpisodeIdentity {
  index?: number;
  number?: number;
  title?: string;
}

interface ParsedDetailRoute {
  providerId: string;
  vodId: number;
}

function parseInternalVodDetailRoute(value: unknown): ParsedDetailRoute | null {
  const route = String(value || "").trim();
  const match = route.match(INTERNAL_VOD_DETAIL_ROUTE_PATTERN);
  if (!match || !Number.isSafeInteger(Number(match[2]))) {
    return null;
  }
  return {
    providerId: match[1],
    vodId: Number(match[2]),
  };
}

function normalizeTitle(value: unknown): string {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, "");
}

function normalizeEpisodeNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function findDyttCloudFallback({
  detailUrl,
  currentSourceId,
  sources,
}: {
  detailUrl?: string;
  currentSourceId?: string;
  sources?: FallbackSource[] | null;
} = {}): FallbackSource | null {
  const detail = parseInternalVodDetailRoute(detailUrl);
  if (detail?.providerId !== "dytt") {
    return null;
  }

  const activeSourceId = String(currentSourceId || "").toLowerCase();
  if (!activeSourceId.includes("m3u8")) {
    return null;
  }

  return (Array.isArray(sources) ? sources : []).find((source) => {
    const sourceId = String(source?.sourceId || "").toLowerCase();
    const sourceName = String(source?.sourceName || "");
    return !sourceId.includes("m3u8")
      && (sourceId === "dytt" || sourceName.includes("电影天堂云"));
  }) || null;
}

/**
 * 跨线路匹配顺序：
 * 1. 集号唯一命中优先（避免新旧线路集数顺序不同导致错集）。
 * 2. 标题唯一命中。
 * 3. 未提供集号/标题时退回原下标；否则返回 -1，由上层决定是否兜底第一集。
 */
export function findMatchingEpisodeIndex<T extends EpisodeIdentity>(
  episodes: T[] | null | undefined,
  target: EpisodeIdentity = {},
): number {
  if (!Array.isArray(episodes) || episodes.length === 0) {
    return -1;
  }

  const targetNumber = normalizeEpisodeNumber(target.number);
  if (targetNumber !== null) {
    const numberMatches = episodes
      .map((episode, index) => ({ index, number: normalizeEpisodeNumber(episode?.number) }))
      .filter((item) => item.number === targetNumber);
    if (numberMatches.length === 1) {
      return numberMatches[0].index;
    }
  }

  const targetTitle = normalizeTitle(target.title);
  if (targetTitle) {
    const titleMatches = episodes
      .map((episode, index) => ({ index, title: normalizeTitle(episode?.title) }))
      .filter((item) => item.title === targetTitle);
    if (titleMatches.length === 1) {
      return titleMatches[0].index;
    }
  }

  if (targetNumber !== null || targetTitle) {
    return -1;
  }

  return Number.isInteger(target.index) && Number(target.index) >= 0 && Number(target.index) < episodes.length
    ? Number(target.index)
    : -1;
}
