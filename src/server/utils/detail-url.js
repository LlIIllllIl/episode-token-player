"use strict";

const INTERNAL_VOD_DETAIL_ROUTE_PATTERN = /^\/([a-z][a-z0-9_-]{0,31})\/vod\/([1-9]\d*)\.html$/;

function parseInternalVodDetailRoute(value) {
  const route = String(value || "").trim();
  const match = route.match(INTERNAL_VOD_DETAIL_ROUTE_PATTERN);
  if (!match || !Number.isSafeInteger(Number(match[2]))) {
    return null;
  }

  return {
    route,
    providerId: match[1],
    vodId: Number(match[2]),
  };
}

function normalizeCatalogDetailUrl(value) {
  return parseInternalVodDetailRoute(value)?.route || "";
}

module.exports = {
  normalizeCatalogDetailUrl,
  parseInternalVodDetailRoute,
};
