import { canonicalCatalogDetailUrl } from "./catalog-url.js?v=vod-only-20261024";

const RECENT_ID_PATTERN = /^[a-f0-9]{64}$/;

function cleanString(value) {
  return String(value || "").trim();
}

function sortRecentPlays(left, right) {
  return right.updatedAt - left.updatedAt || left.id.localeCompare(right.id);
}

export function normalizeRecentPlay(item = {}) {
  const id = cleanString(item.id).toLowerCase();
  const detailUrl = canonicalCatalogDetailUrl(item.detailUrl);
  const dramaName = cleanString(item.dramaName);
  const episodeIndex = Number(item.episodeIndex);
  const rawEpisodeNumber = Number(item.episodeNumber);

  if (!RECENT_ID_PATTERN.test(id) || !detailUrl || !dramaName || !Number.isSafeInteger(episodeIndex) || episodeIndex < 0) {
    return null;
  }

  const episodeNumber = Number.isSafeInteger(rawEpisodeNumber) && rawEpisodeNumber > 0
    ? rawEpisodeNumber
    : episodeIndex + 1;

  const updatedAt = Number(item.updatedAt);

  return {
    id,
    detailUrl,
    dramaName,
    sourceId: cleanString(item.sourceId),
    episodeIndex,
    episodeNumber,
    episodeTitle: cleanString(item.episodeTitle) || `第 ${episodeNumber} 集`,
    progressSeconds: Number.isFinite(Number(item.progressSeconds)) ? Math.max(0, Number(item.progressSeconds)) : 0,
    durationSeconds: Number.isFinite(Number(item.durationSeconds)) ? Math.max(0, Number(item.durationSeconds)) : 0,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
  };
}

export function normalizeRecentPlays(items) {
  if (!Array.isArray(items)) {
    return [];
  }

  const seenIds = new Set();
  const seenDramaNames = new Set();
  return items
    .map(normalizeRecentPlay)
    .filter(Boolean)
    .sort(sortRecentPlays)
    .filter((item) => {
      if (seenIds.has(item.id) || seenDramaNames.has(item.dramaName)) {
        return false;
      }
      seenIds.add(item.id);
      seenDramaNames.add(item.dramaName);
      return true;
    });
}

export function mergeRecentPlay(items, item, maxItems = 10) {
  const normalized = normalizeRecentPlay(item);
  if (!normalized) {
    return normalizeRecentPlays(items).slice(0, maxItems);
  }

  return [normalized, ...normalizeRecentPlays(items).filter((current) => (
    current.id !== normalized.id && current.dramaName !== normalized.dramaName
  ))]
    .sort(sortRecentPlays)
    .slice(0, maxItems);
}
