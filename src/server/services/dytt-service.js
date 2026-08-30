"use strict";

const { createTtlCache } = require("./ttl-cache");
const { getAttr, normalizeDramaName, stripTags } = require("../utils/html");
const { parseInternalVodDetailRoute } = require("../utils/detail-url");

const DYTT_PUBLIC_DETAIL_PATH_PATTERN = /^\/index\.php\/vod\/detail\/id\/([1-9]\d*)\.html$/;
const DYTT_PUBLIC_SEARCH_PATH = "/index.php/vod/search.html";
const DYTT_PUBLIC_RESULT_LIMIT = 50;
const DYTT_DETAIL_BATCH_SIZE = 20;
const DYTT_PUBLIC_CHALLENGE_PATTERN =
  /(?:captcha|cf-chl-|challenge-platform|turnstile|人机验证|访问过于频繁|安全验证)/i;
const VOD_PROVIDER_ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const SOURCE_NAME_MAP = Object.freeze({
  dytt: "电影天堂云",
  dyttm3u8: "电影天堂 M3U8",
});

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function normalizePositiveInteger(value, fallback = 1) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function normalizeBaseUrl(rawUrl, label) {
  let url;

  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`${label} 不是有效 URL`);
  }

  if (
    !new Set(["http:", "https:"]).has(url.protocol)
    || !url.hostname
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new Error(`${label} 必须是不含凭据、查询和片段的 http/https URL`);
  }

  return url;
}

function normalizeExternalUrl(rawUrl) {
  const value = String(rawUrl || "").trim();
  if (!value) {
    return "";
  }

  try {
    const url = new URL(value);
    if (
      !new Set(["http:", "https:"]).has(url.protocol)
      || !url.hostname
      || url.username
      || url.password
    ) {
      return "";
    }
    return url.toString();
  } catch {
    return "";
  }
}

function isHlsUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return /\.m3u8(?:$|[?#])/i.test(url.pathname + url.search);
  } catch {
    return false;
  }
}

function buildInternalDetailRoute(vodId, providerId) {
  return `/${providerId}/vod/${vodId}.html`;
}

function buildInternalSearchRoute(keyword, page, providerId) {
  const params = new URLSearchParams({ wd: keyword, page: String(page) });
  return `/${providerId}/search?${params.toString()}`;
}

function buildApiUrl(apiBaseUrl, params) {
  const url = new URL(apiBaseUrl);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, String(value));
  }
  return url.toString();
}

function buildPublicSearchUrl(keyword, page, publicOrigin) {
  if (page > 1) {
    const encodedKeyword = encodeURIComponent(keyword);
    return new URL(
      `/index.php/vod/search/page/${page}/wd/${encodedKeyword}.html`,
      publicOrigin,
    ).toString();
  }

  const url = new URL(DYTT_PUBLIC_SEARCH_PATH, publicOrigin);
  url.searchParams.set("wd", keyword);
  return url.toString();
}

function parsePublicSearchPage(body, publicOrigin, requestedPage) {
  const html = String(body || "");
  const anchorPattern = /<a\b[^>]*>[\s\S]*?<\/a>/gi;
  const entries = [];
  const seen = new Set();

  for (const anchor of html.match(anchorPattern) || []) {
    const href = getAttr(anchor, "href");
    let url;

    try {
      url = new URL(href, publicOrigin);
    } catch {
      continue;
    }

    const match = url.origin === publicOrigin
      && !url.search
      && !url.hash
      && url.pathname.match(DYTT_PUBLIC_DETAIL_PATH_PATTERN);
    const vodId = match ? Number(match[1]) : 0;
    if (!Number.isSafeInteger(vodId) || vodId < 1 || seen.has(vodId)) {
      continue;
    }

    const titleMatch = anchor.match(
      /<div\b[^>]*class=(?:"[^"]*group-hover:text-blue-500[^"]*"|'[^']*group-hover:text-blue-500[^']*')[^>]*>([\s\S]*?)<\/div>/i,
    );
    const title = normalizeDramaName(titleMatch?.[1]);
    if (!title) {
      continue;
    }

    seen.add(vodId);
    entries.push({ title, vodId });
    if (entries.length >= DYTT_PUBLIC_RESULT_LIMIT) {
      break;
    }
  }

  const paginationMatch = stripTags(html).match(/共\s*(\d+)\s*条数据,\s*当前\s*(\d+)\s*\/\s*(\d+)\s*页/);
  const currentPage = paginationMatch
    ? normalizePositiveInteger(paginationMatch[2], requestedPage)
    : requestedPage;
  const totalPages = paginationMatch
    ? Math.max(currentPage, normalizePositiveInteger(paginationMatch[3], currentPage))
    : currentPage;

  return {
    entries,
    currentPage,
    totalPages,
    pageVerified: Boolean(paginationMatch),
  };
}

function delay(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function parseApiPayload(body, providerName) {
  let payload;

  try {
    payload = JSON.parse(String(body || "").replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`${providerName}接口返回了无效 JSON`);
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`${providerName}接口响应结构不正确`);
  }

  if (Number(payload.code) !== 1) {
    const message = stripTags(String(payload.msg || "")).slice(0, 160);
    throw new Error(message ? `${providerName}接口请求失败：${message}` : `${providerName}接口请求失败`);
  }

  if (!Array.isArray(payload.list)) {
    throw new Error(`${providerName}接口缺少数据列表`);
  }

  return payload;
}

function buildSearchPagination(keyword, currentPage, totalPages, providerId) {
  const pageNumbers = new Set([1, totalPages]);
  for (let page = Math.max(1, currentPage - 2); page <= Math.min(totalPages, currentPage + 2); page += 1) {
    pageNumbers.add(page);
  }
  const pages = Array.from(pageNumbers)
    .sort((left, right) => left - right)
    .map((page) => ({
      page,
      url: page === currentPage ? "" : buildInternalSearchRoute(keyword, page, providerId),
      current: page === currentPage,
    }));

  return {
    currentPage,
    totalPages,
    previous: currentPage > 1
      ? { page: currentPage - 1, url: buildInternalSearchRoute(keyword, currentPage - 1, providerId) }
      : null,
    next: currentPage < totalPages
      ? { page: currentPage + 1, url: buildInternalSearchRoute(keyword, currentPage + 1, providerId) }
      : null,
    pages,
  };
}

function parseSearchPage(payload, keyword, requestedPage, providerId) {
  const currentPage = normalizePositiveInteger(payload.page, requestedPage);
  const totalPages = Math.max(currentPage, normalizePositiveInteger(payload.pagecount, currentPage));
  const results = [];
  const seen = new Set();

  for (const item of payload.list) {
    const vodId = Number(item?.vod_id);
    const title = normalizeDramaName(item?.vod_name);
    if (!Number.isSafeInteger(vodId) || vodId < 1 || !title || seen.has(vodId)) {
      continue;
    }

    seen.add(vodId);
    const typeName = stripTags(item.type_name || item.vod_class || "");
    const year = stripTags(item.vod_year || "");
    results.push({
      title,
      detailUrl: buildInternalDetailRoute(vodId, providerId),
      cover: normalizeExternalUrl(item.vod_pic),
      remark: stripTags(item.vod_remarks || ""),
      meta: [typeName, year].filter(Boolean).join(" / "),
      actors: stripTags(item.vod_actor || ""),
      desc: stripTags(item.vod_blurb || item.vod_content || ""),
    });
  }

  return {
    results,
    pagination: buildSearchPagination(keyword, currentPage, totalPages, providerId),
  };
}

function parseEpisodeNumber(title, fallback) {
  const match = String(title || "").match(/\d+/);
  const number = match ? Number(match[0]) : fallback;
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function parseEpisodeGroup(rawGroup) {
  const episodes = [];
  const seen = new Set();

  for (const rawItem of String(rawGroup || "").split("#")) {
    const separatorIndex = rawItem.indexOf("$");
    const rawTitle = separatorIndex >= 0 ? rawItem.slice(0, separatorIndex) : "";
    const rawUrl = separatorIndex >= 0 ? rawItem.slice(separatorIndex + 1) : rawItem;
    const url = normalizeExternalUrl(rawUrl);

    if (!url || seen.has(url)) {
      continue;
    }

    seen.add(url);
    const fallbackNumber = episodes.length + 1;
    const title = stripTags(rawTitle).slice(0, 200) || `第 ${fallbackNumber} 集`;
    episodes.push({
      number: parseEpisodeNumber(title, fallbackNumber),
      title,
      url,
    });
  }

  return episodes;
}

function parseSourceNames(rawValue) {
  const value = String(rawValue || "");
  const separator = value.includes("$$$") ? "$$$" : ",";
  return value.split(separator).map((item) => item.trim());
}

function normalizeSourceId(rawName, index, seen) {
  const base = String(rawName || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "")
    .slice(0, 80) || `source-${index + 1}`;
  let sourceId = base;
  let suffix = 2;

  while (seen.has(sourceId)) {
    sourceId = `${base}-${suffix}`;
    suffix += 1;
  }
  seen.add(sourceId);
  return sourceId;
}

function parseVodSources(item) {
  const names = parseSourceNames(item?.vod_play_from);
  const groups = String(item?.vod_play_url || "").split("$$$");
  const seenIds = new Set();
  const sources = [];

  for (let index = 0; index < Math.max(names.length, groups.length); index += 1) {
    const episodes = parseEpisodeGroup(groups[index]);
    if (episodes.length === 0) {
      continue;
    }

    const rawName = names[index] || "";
    const sourceId = normalizeSourceId(rawName, index, seenIds);
    sources.push({
      sourceId,
      sourceName: SOURCE_NAME_MAP[sourceId] || stripTags(rawName).slice(0, 120) || `播放源 ${index + 1}`,
      count: episodes.length,
      episodes,
    });
  }

  // 现有播放器可直接播放 HLS，优先使用 M3U8，云播放页作为回退源。
  sources.sort((left, right) => Number(right.sourceId.includes("m3u8")) - Number(left.sourceId.includes("m3u8")));
  return sources;
}

function parseVodDetailItem(item, detailUrl) {
  return {
    dramaName: normalizeDramaName(item?.vod_name) || "搜索导入剧集",
    detailUrl,
    cover: normalizeExternalUrl(item?.vod_pic),
    remark: stripTags(item?.vod_remarks || ""),
    meta: [stripTags(item?.type_name || item?.vod_class || ""), stripTags(item?.vod_year || "")]
      .filter(Boolean)
      .join(" / "),
    actors: stripTags(item?.vod_actor || ""),
    desc: stripTags(item?.vod_blurb || item?.vod_content || ""),
    sources: parseVodSources(item),
  };
}

function mergeSearchDetail(result, detail) {
  return {
    ...result,
    cover: detail.cover || result.cover,
    remark: detail.remark || result.remark,
    meta: detail.meta || result.meta,
    actors: detail.actors || result.actors,
    desc: detail.desc || result.desc,
  };
}

function createVodApiService({
  providerId,
  providerName,
  apiBaseUrl,
  canonicalOrigin,
  publicSearchEnabled = false,
  publicSearchOrigin = "",
  publicSearchCacheTtlMs = 15 * 60 * 1000,
  publicSearchMinIntervalMs = 3000,
  fetchText,
  searchRequestTimeoutMs,
  searchRetryLimit,
  searchCacheTtlMs,
  detailRequestTimeoutMs,
  detailRetryLimit,
  detailCacheTtlMs,
  detailStaleTtlMs,
}) {
  if (typeof fetchText !== "function") {
    throw new Error("VOD API service requires fetchText");
  }
  if (!VOD_PROVIDER_ID_PATTERN.test(String(providerId || ""))) {
    throw new Error("VOD 来源 ID 格式不正确");
  }

  const normalizedProviderName = stripTags(providerName || providerId).slice(0, 120) || providerId;
  const apiBase = normalizeBaseUrl(apiBaseUrl, `${normalizedProviderName} API_BASE_URL`);
  const canonicalBase = normalizeBaseUrl(canonicalOrigin, "SEARCH_ORIGIN");
  const publicSearchBase = publicSearchEnabled
    ? normalizeBaseUrl(publicSearchOrigin, `${normalizedProviderName} PUBLIC_SEARCH_ORIGIN`)
    : null;
  const normalizedApiBaseUrl = apiBase.toString();
  const normalizedCanonicalOrigin = canonicalBase.origin;
  const normalizedPublicSearchOrigin = publicSearchBase?.origin || "";
  const searchPath = `/${providerId}/search`;
  const searchCache = createTtlCache({ ttlMs: searchCacheTtlMs, maxSize: 100 });
  const publicSearchCache = createTtlCache({ ttlMs: publicSearchCacheTtlMs, maxSize: 100 });
  const detailCache = createTtlCache({
    ttlMs: detailCacheTtlMs,
    staleTtlMs: Number(detailStaleTtlMs || 0),
    maxSize: 100,
  });
  let publicSearchQueue = Promise.resolve();
  let publicSearchLastRequestAt = 0;

  function parseSearchPageRoute(rawRoute) {
    const route = String(rawRoute || "").trim();
    if (!route.startsWith("/") || route.startsWith("//")) {
      return null;
    }

    try {
      const url = new URL(route, normalizedCanonicalOrigin);
      return url.origin === normalizedCanonicalOrigin && !url.hash ? url : null;
    } catch {
      return null;
    }
  }

  function ownsSearchPageUrl(rawRoute) {
    return parseSearchPageRoute(rawRoute)?.pathname === searchPath;
  }

  function ownsDetailUrl(rawUrl) {
    return parseInternalVodDetailRoute(rawUrl)?.providerId === providerId;
  }

  function assertSearchPageUrl(rawRoute, keyword, expectedPage) {
    const url = parseSearchPageRoute(rawRoute);
    if (!url || url.pathname !== searchPath) {
      throw validationError(`只允许使用${normalizedProviderName}的分页链接`);
    }

    const linkedKeyword = String(url.searchParams.get("wd") || "").trim();
    const linkedPage = Number(url.searchParams.get("page"));
    if (linkedKeyword !== keyword) {
      throw validationError(`${normalizedProviderName}分页链接与搜索关键词不匹配`);
    }
    if (!Number.isSafeInteger(linkedPage) || linkedPage < 1 || linkedPage !== expectedPage) {
      throw validationError(`${normalizedProviderName}分页链接页码不匹配`);
    }
    return linkedPage;
  }

  function assertDetailUrl(rawUrl) {
    const detail = parseInternalVodDetailRoute(rawUrl);
    if (!detail || detail.providerId !== providerId) {
      throw validationError(`只允许解析${normalizedProviderName}的详情链接`);
    }
    return {
      detailUrl: detail.route,
      vodId: detail.vodId,
    };
  }

  function assertResponseOrigin(finalUrl) {
    if (finalUrl && new URL(finalUrl).origin !== apiBase.origin) {
      throw new Error(`${normalizedProviderName}接口发生了非预期跨域重定向`);
    }
  }

  function assertPublicSearchResponse(finalUrl, body) {
    if (finalUrl && new URL(finalUrl).origin !== normalizedPublicSearchOrigin) {
      throw new Error(`${normalizedProviderName}公开搜索发生了非预期跨域重定向`);
    }
    if (DYTT_PUBLIC_CHALLENGE_PATTERN.test(String(body || ""))) {
      throw new Error(`${normalizedProviderName}公开搜索触发了访问验证`);
    }
  }

  async function fetchPublicSearchPage(keyword, requestedPage) {
    const execute = async () => {
      const now = Date.now();
      const waitMs = Math.max(0, publicSearchMinIntervalMs - (now - publicSearchLastRequestAt));
      await delay(waitMs);
      publicSearchLastRequestAt = Date.now();

      const requestUrl = buildPublicSearchUrl(keyword, requestedPage, normalizedPublicSearchOrigin);
      const response = await fetchText(requestUrl, {
        referer: `${normalizedPublicSearchOrigin}/`,
        timeoutMs: searchRequestTimeoutMs,
        attempts: 0,
      });
      assertPublicSearchResponse(response.finalUrl, response.body);
      const publicPage = parsePublicSearchPage(
        response.body,
        normalizedPublicSearchOrigin,
        requestedPage,
      );
      if (publicPage.pageVerified && publicPage.currentPage !== requestedPage) {
        throw new Error(`${normalizedProviderName}公开搜索返回了错误页码`);
      }
      return publicPage;
    };

    const task = publicSearchQueue.then(execute, execute);
    publicSearchQueue = task.catch(() => {});
    return task;
  }

  async function searchPublicCatalog(keyword, requestedPage) {
    const publicPage = await publicSearchCache.remember(
      `${keyword}\n${requestedPage}`,
      () => fetchPublicSearchPage(keyword, requestedPage),
    );
    const { entries } = publicPage;
    if (entries.length === 0) {
      return { ...publicPage, results: [] };
    }

    const detailItems = await fetchDetailItems(entries.map((entry) => entry.vodId));
    const itemsById = new Map(detailItems.map((item) => [Number(item?.vod_id), item]));
    const results = [];

    for (const entry of entries) {
      const item = itemsById.get(entry.vodId);
      if (!item) {
        continue;
      }

      const detailUrl = buildInternalDetailRoute(entry.vodId, providerId);
      const detail = parseVodDetailItem(item, detailUrl);
      detailCache.set(String(entry.vodId), detail);
      results.push({
        title: normalizeDramaName(item.vod_name) || entry.title,
        detailUrl,
        cover: detail.cover,
        remark: detail.remark,
        meta: detail.meta,
        actors: detail.actors,
        desc: detail.desc,
      });
    }

    return { ...publicPage, results };
  }

  async function fetchDetailItems(vodIds) {
    const items = [];

    for (let index = 0; index < vodIds.length; index += DYTT_DETAIL_BATCH_SIZE) {
      const batch = vodIds.slice(index, index + DYTT_DETAIL_BATCH_SIZE);
      const requestUrl = buildApiUrl(normalizedApiBaseUrl, {
        ac: "detail",
        ids: batch.join(","),
      });
      const response = await fetchText(requestUrl, {
        referer: normalizedApiBaseUrl,
        timeoutMs: detailRequestTimeoutMs,
        attempts: Math.max(0, Number(detailRetryLimit || 0)),
      });
      assertResponseOrigin(response.finalUrl);
      const payload = parseApiPayload(response.body, normalizedProviderName);
      items.push(...payload.list);
    }

    return items;
  }

  async function enrichSearchResults(results) {
    const entries = [];

    for (const result of results) {
      try {
        const { detailUrl, vodId } = assertDetailUrl(result.detailUrl);
        entries.push({ detailUrl, result, vodId });
      } catch {
        // 搜索结果由内部生成；单条 canonical 地址异常时保留列表数据。
      }
    }

    if (entries.length === 0) {
      return results;
    }

    try {
      const detailItems = await fetchDetailItems(entries.map((entry) => entry.vodId));
      const entriesById = new Map(entries.map((entry) => [entry.vodId, entry]));
      const detailsByUrl = new Map();

      for (const item of detailItems) {
        const vodId = Number(item?.vod_id);
        const entry = entriesById.get(vodId);
        if (!entry) {
          continue;
        }

        const detail = parseVodDetailItem(item, entry.detailUrl);
        detailCache.set(String(vodId), detail);
        detailsByUrl.set(entry.detailUrl, detail);
      }

      return results.map((result) => {
        const detail = detailsByUrl.get(result.detailUrl);
        return detail ? mergeSearchDetail(result, detail) : result;
      });
    } catch {
      // 详情补全是增强路径，失败时仍返回列表结果并保留原站回退语义。
      return results;
    }
  }

  async function search(keyword, options = {}) {
    const normalizedKeyword = String(keyword || "").trim();
    const requestedPage = normalizePositiveInteger(options.page);
    if (!normalizedKeyword) {
      throw validationError("请输入剧名关键词");
    }
    if (options.pageUrl) {
      assertSearchPageUrl(options.pageUrl, normalizedKeyword, requestedPage);
    }

    return searchCache.remember(`${normalizedKeyword}\n${requestedPage}`, async () => {
      const requestUrl = buildApiUrl(normalizedApiBaseUrl, {
        ac: "list",
        wd: normalizedKeyword,
        pg: requestedPage,
      });
      const response = await fetchText(requestUrl, {
        referer: normalizedApiBaseUrl,
        timeoutMs: searchRequestTimeoutMs,
        attempts: Math.max(0, Number(searchRetryLimit || 0)),
      });
      assertResponseOrigin(response.finalUrl);
      const payload = parseApiPayload(response.body, normalizedProviderName);
      const searchPage = parseSearchPage(
        payload,
        normalizedKeyword,
        requestedPage,
        providerId,
      );
      let publicSearchHit = false;
      if (publicSearchEnabled && searchPage.results.length === 0) {
        const publicPage = await searchPublicCatalog(normalizedKeyword, requestedPage);
        if (publicPage.results.length > 0) {
          publicSearchHit = true;
          searchPage.results = publicPage.results;
          searchPage.pagination = buildSearchPagination(
            normalizedKeyword,
            publicPage.currentPage,
            publicPage.totalPages,
            providerId,
          );
        }
      }
      if (!publicSearchHit) {
        searchPage.results = await enrichSearchResults(searchPage.results);
      }
      return {
        keyword: normalizedKeyword,
        searchUrl: buildInternalSearchRoute(normalizedKeyword, requestedPage, providerId),
        ...searchPage,
      };
    });
  }

  async function loadDetail(detailUrl, vodId) {
    return detailCache.remember(String(vodId), async () => {
      const detailItems = await fetchDetailItems([vodId]);
      const item = detailItems.find((candidate) => Number(candidate?.vod_id) === vodId);
      if (!item) {
        throw new Error(`${normalizedProviderName}没有找到该影片`);
      }

      return parseVodDetailItem(item, detailUrl);
    });
  }

  async function getDetail(rawDetailUrl) {
    const { detailUrl, vodId } = assertDetailUrl(rawDetailUrl);
    return loadDetail(detailUrl, vodId);
  }

  async function importSource(rawDetailUrl, requestedSourceId, requestedDramaName = "") {
    const { detailUrl, vodId } = assertDetailUrl(rawDetailUrl);
    const detail = await loadDetail(detailUrl, vodId);
    const source = detail.sources.find((item) => item.sourceId === requestedSourceId) || detail.sources[0];
    if (!source) {
      throw new Error(`${normalizedProviderName}没有可用播放列表`);
    }

    const preferredDramaName = normalizeDramaName(requestedDramaName);
    const dramaName = preferredDramaName && preferredDramaName.length <= 160
      ? preferredDramaName
      : detail.dramaName;
    const episodes = source.episodes.map((episode) => ({
      number: episode.number,
      title: episode.title,
      playUrl: "",
      mediaUrl: isHlsUrl(episode.url) ? episode.url : "",
      url: episode.url,
      resolved: true,
    }));

    return {
      dramaName,
      detailUrl,
      sources: detail.sources.map((item) => ({
        sourceId: item.sourceId,
        sourceName: item.sourceName,
        count: item.count,
      })),
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      episodePanelTitle: `${dramaName} · ${source.sourceName}`,
      episodeCountText: `共 ${episodes.length} 集`,
      lazyResolve: false,
      episodes,
    };
  }

  async function resolveEpisode() {
    throw validationError(`${normalizedProviderName}已返回播放直链，无需再次解析`);
  }

  return {
    getDetail,
    importSource,
    ownsDetailUrl,
    ownsPlayUrl: () => false,
    ownsSearchPageUrl,
    resolveEpisode,
    search,
  };
}

module.exports = {
  createVodApiService,
  parseVodSources,
};
