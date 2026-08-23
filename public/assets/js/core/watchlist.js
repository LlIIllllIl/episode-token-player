const WATCHLIST_KEY_PATTERN = /^[a-f0-9]{64}$/;

export function canonicalWatchlistUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }

  try {
    const parsed = new URL(raw, globalThis.location?.origin || "http://localhost");
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return raw;
  }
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
  const unique = new Map();

  (Array.isArray(items) ? items : []).forEach((item) => {
    const normalized = normalizeWatchlistItem(item);
    if (normalized) {
      unique.set(normalized.detailUrl, normalized);
    }
  });

  return [...unique.values()].sort((left, right) => (
    right.updatedAt - left.updatedAt || left.id.localeCompare(right.id)
  ));
}

export function mergeWatchlistItem(items, item) {
  const normalized = normalizeWatchlistItem(item);
  if (!normalized) {
    return normalizeWatchlistItems(items);
  }

  return [
    normalized,
    ...normalizeWatchlistItems(items).filter((current) => current.detailUrl !== normalized.detailUrl),
  ];
}

export function findWatchlistItem(items, detailUrl) {
  const key = canonicalWatchlistUrl(detailUrl);
  return (Array.isArray(items) ? items : []).find((item) => item.detailUrl === key) || null;
}
