import { canonicalCatalogDetailUrl } from "./catalog-url.js?v=relative-vod-detail-20260829";

const WATCHLIST_KEY_PATTERN = /^[a-f0-9]{64}$/;

function sortWatchlistItems(left, right) {
  return right.updatedAt - left.updatedAt || left.id.localeCompare(right.id);
}

export function canonicalWatchlistUrl(value) {
  return canonicalCatalogDetailUrl(value);
}

export function normalizeWatchlistItem(item = {}) {
  const id = String(item.id || "").trim().toLowerCase();
  const detailUrl = canonicalWatchlistUrl(item.detailUrl);
  const dramaName = String(item.dramaName || "").trim();

  if (!WATCHLIST_KEY_PATTERN.test(id) || !detailUrl || !dramaName) {
    return null;
  }

  return {
    id,
    detailUrl,
    dramaName,
    cover: String(item.cover || "").trim(),
    remark: String(item.remark || "").trim(),
    meta: String(item.meta || "").trim(),
    actors: String(item.actors || "").trim(),
    createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : 0,
    updatedAt: Number.isFinite(Number(item.updatedAt)) ? Number(item.updatedAt) : 0,
  };
}

export function normalizeWatchlistItems(items) {
  const seenIds = new Set();
  const seenDramaNames = new Set();
  return (Array.isArray(items) ? items : [])
    .map(normalizeWatchlistItem)
    .filter(Boolean)
    .sort(sortWatchlistItems)
    .filter((item) => {
      if (seenIds.has(item.id) || seenDramaNames.has(item.dramaName)) {
        return false;
      }
      seenIds.add(item.id);
      seenDramaNames.add(item.dramaName);
      return true;
    });
}

export function mergeWatchlistItem(items, item) {
  const normalized = normalizeWatchlistItem(item);
  if (!normalized) {
    return normalizeWatchlistItems(items);
  }

  return [
    normalized,
    ...normalizeWatchlistItems(items).filter((current) => (
      current.id !== normalized.id && current.dramaName !== normalized.dramaName
    )),
  ];
}

export function findWatchlistItem(items, detailUrl) {
  const key = canonicalWatchlistUrl(detailUrl);
  return (Array.isArray(items) ? items : []).find((item) => item.detailUrl === key) || null;
}
