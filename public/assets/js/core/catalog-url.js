const INTERNAL_VOD_DETAIL_ROUTE_PATTERN = /^\/([a-z][a-z0-9_-]{0,31})\/vod\/([1-9]\d*)\.html$/;

export function parseInternalVodDetailRoute(value) {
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

export function canonicalCatalogDetailUrl(value) {
  const raw = String(value || "").trim();
  const internalRoute = parseInternalVodDetailRoute(raw);
  if (internalRoute) {
    return internalRoute.route;
  }

  try {
    const parsed = new URL(raw);
    if (
      !new Set(["http:", "https:"]).has(parsed.protocol)
      || parsed.username
      || parsed.password
      || parseInternalVodDetailRoute(parsed.pathname)
    ) {
      return "";
    }
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "";
  }
}
