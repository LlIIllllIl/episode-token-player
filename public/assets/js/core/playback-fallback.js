import { parseInternalVodDetailRoute } from "./catalog-url.js?v=relative-vod-detail-20260829";

function normalizeTitle(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, "");
}

function normalizeEpisodeNumber(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function findDyttCloudFallback({ detailUrl, currentSourceId, sources } = {}) {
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

export function findMatchingEpisodeIndex(episodes, target = {}) {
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

  return Number.isInteger(target.index) && target.index >= 0 && target.index < episodes.length
    ? target.index
    : -1;
}
