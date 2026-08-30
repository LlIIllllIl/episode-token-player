"use strict";

const INTERNAL_VOD_DETAIL_ROUTE_PATTERN = /^\/([a-z][a-z0-9_-]{0,31})\/vod\/([1-9]\d*)\.html$/;

function parseInternalVodDetailRoute(value) {
  const route = String(value || "").trim();
  const match = route.match(INTERNAL_VOD_DETAIL_ROUTE_PATTERN);
  if (!match) {
    return null;
  }

  return {
    route,
    providerId: match[1],
    vodId: Number(match[2]),
  };
}

function normalizeCatalogDetailUrl(value, searchOrigin) {
  const raw = String(value || "").trim();
  const internalRoute = parseInternalVodDetailRoute(raw);
  if (internalRoute) {
    return internalRoute.route;
  }

  let parsed;
  let allowedOrigin;
  try {
    parsed = new URL(raw);
    allowedOrigin = new URL(searchOrigin).origin;
  } catch {
    return "";
  }

  if (
    !new Set(["http:", "https:"]).has(parsed.protocol)
    || parsed.origin !== allowedOrigin
    || parsed.username
    || parsed.password
    || parseInternalVodDetailRoute(parsed.pathname)
  ) {
    return "";
  }

  parsed.hash = "";
  return parsed.toString();
}

function convertLegacyVodDetailUrl(value, searchOrigin) {
  let parsed;
  let allowedOrigin;
  try {
    parsed = new URL(String(value || "").trim());
    allowedOrigin = new URL(searchOrigin).origin;
  } catch {
    return "";
  }

  if (
    !new Set(["http:", "https:"]).has(parsed.protocol)
    || parsed.origin !== allowedOrigin
    || parsed.username
    || parsed.password
    || parsed.search
    || parsed.hash
  ) {
    return "";
  }

  return parseInternalVodDetailRoute(parsed.pathname)?.route || "";
}

module.exports = {
  convertLegacyVodDetailUrl,
  normalizeCatalogDetailUrl,
  parseInternalVodDetailRoute,
};
