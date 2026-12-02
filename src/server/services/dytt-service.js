"use strict";

const { createTtlCache } = require("./ttl-cache");
const { getAttr, normalizeDramaName, stripTags } = require("../utils/html");
const { parseInternalVodDetailRoute } = require("../utils/detail-url");

const DYTT_PUBLIC_DETAIL_PATH_PATTERN = /^\/index\.php\/vod\/detail\/id\/([1-9]\d*)\.html$/;
const DYTT_PUBLIC_SEARCH_PATH = "/index.php/vod/search.html";
const DYTT_PUBLIC_RESULT_LIMIT = 50;
const DYTT_DETAIL_BATCH_SIZE = 20;
// 详情批次互不依赖，真实耗时基本是网络往返而非服务端计算，并发 3 批即可把
// 串行延迟摊平；再高只是增加被上游限流的风险，没有可测收益。
const DYTT_DETAIL_BATCH_CONCURRENCY = 3;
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

// 公开站标题所在的 div 目前靠 Tailwind 原子类 group-hover:text-blue-500 定位。
// 原子类只是悬停配色，官网换模板时会随手改掉，而改掉之后整页结果会被静默丢弃。
// 因此按「语义最精确 → 最宽松」的顺序逐级降级，任一级命中即可。
const PUBLIC_TITLE_PATTERNS = [
  // 一级：现有标记，最精确。
  /<div\b[^>]*class=(?:"[^"]*group-hover:text-blue-500[^"]*"|'[^']*group-hover:text-blue-500[^']*')[^>]*>([\s\S]*?)<\/div>/i,
  // 二级：同一容器里的英文名 div（text-gray-500）。模板微调类名时通常保留配色语义。
  /<div\b[^>]*class=(?:"[^"]*text-gray-500[^"]*"|'[^']*text-gray-500[^']*')[^>]*>([\s\S]*?)<\/div>/i,
];

function parsePublicEntryTitle(anchor) {
  for (const pattern of PUBLIC_TITLE_PATTERNS) {
    const title = normalizeDramaName(anchor.match(pattern)?.[1]);
    if (title) {
      return title;
    }
  }

  // 三级：整段锚文本里第一个有意义的短文本块。封面图与评分会被 img/svg 排除，
  // 剩下的通常就是标题；60 字符上限用来滤掉简介、演员表这类长文本。
  const textBlocks = String(anchor)
    .replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .split(/<[^>]+>/)
    .map((block) => block.trim())
    .filter(Boolean);
  for (const block of textBlocks) {
    // 官网每条结果都以评分开场（实测 24/24 都是 "6.1" 这种纯数字块），
    // 直接取第一个文本块会拿到评分而不是剧名。
    if (/^\d+(?:\.\d+)?$/.test(block)) {
      continue;
    }
    const title = normalizeDramaName(block);
    if (title && title.length <= 60) {
      return title;
    }
  }

  return "";
}

function parsePublicSearchPage(body, publicOrigin, requestedPage) {
  const html = String(body || "");
  const anchorPattern = /<a\b[^>]*>[\s\S]*?<\/a>/gi;
  const entries = [];
  const seen = new Set();
  // 详情链接存在但标题全部解析失败，说明官网模板变了。这时返回空数组会让
  // 调用方误判成「官网也没有这部剧」，必须单独计数以便上报。
  let titleMisses = 0;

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

    const title = parsePublicEntryTitle(anchor);
    if (!title) {
      titleMisses += 1;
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
    titleMisses,
  };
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

const MAX_PARSED_EPISODE_NUMBER = 5000;
const DATE_OR_YEAR_PATTERN = /(?:^|[^\d])(?:19|20)\d{2}(?:[-./年]?\d{1,2}[-./月]?\d{1,2}日?)?(?=[^\d]|$)/g;
const RESOLUTION_PATTERN = /(?:^|[^\d])(?:480|720|1080|1440|2160|4320)\s*p|\b[248]k\b/gi;

function parseEpisodeNumber(title, fallback) {
  const raw = String(title || "").trim();
  if (!raw) {
    return fallback;
  }

  // 1) 显式集/期/话/回或 EP/E 编号；限制 1~4 位，避免把「第 20261010 期」当成集号。
  const explicitMatch = raw.match(
    /(?:第\s*0*(\d{1,4})\s*[集期话話回]|(?:^|[\s\-_.[\](【（]|s\d{1,2})(?:ep|e)\s*0*(\d{1,4}))(?![\d])/i,
  );
  if (explicitMatch) {
    const number = Number(explicitMatch[1] || explicitMatch[2]);
    if (Number.isSafeInteger(number) && number >= 1 && number <= MAX_PARSED_EPISODE_NUMBER) {
      return number;
    }
  }

  // 2) 剥离日期（20261010 / 2026-10-10）、年份与分辨率后，仅匹配纯数字主标题（如 "01"、"12完结"）。
  const cleaned = raw
    .replace(DATE_OR_YEAR_PATTERN, " ")
    .replace(RESOLUTION_PATTERN, " ")
    .trim();
  const plainMatch = cleaned.match(
    /^0*(\d{1,4})(?:\s*(?:集|期|话|話|回|完结|完|大结局|超清|高清|HD|BD|中字|国语|粤语)?)$/i,
  );
  if (plainMatch) {
    const number = Number(plainMatch[1]);
    if (Number.isSafeInteger(number) && number >= 1 && number <= MAX_PARSED_EPISODE_NUMBER) {
      return number;
    }
  }

  return fallback;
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
  publicSearchEnabled = false,
  publicSearchOrigin = "",
  publicSearchCacheTtlMs = 15 * 60 * 1000,
  fetchText,
  searchRequestTimeoutMs,
  searchCacheTtlMs,
  detailRequestTimeoutMs,
  detailCacheTtlMs,
  detailStaleTtlMs,
  logger = console,
}) {
  if (typeof fetchText !== "function") {
    throw new Error("VOD API service requires fetchText");
  }
  if (!VOD_PROVIDER_ID_PATTERN.test(String(providerId || ""))) {
    throw new Error("VOD 来源 ID 格式不正确");
  }

  const normalizedProviderName = stripTags(providerName || providerId).slice(0, 120) || providerId;
  const apiBase = normalizeBaseUrl(apiBaseUrl, `${normalizedProviderName} API_BASE_URL`);
  const publicSearchBase = publicSearchEnabled
    ? normalizeBaseUrl(publicSearchOrigin, `${normalizedProviderName} PUBLIC_SEARCH_ORIGIN`)
    : null;
  const normalizedApiBaseUrl = apiBase.toString();
  const internalOrigin = "http://catalog.internal";
  const normalizedPublicSearchOrigin = publicSearchBase?.origin || "";
  const searchPath = `/${providerId}/search`;
  const searchCache = createTtlCache({ ttlMs: searchCacheTtlMs, maxSize: 100 });
  const publicSearchCache = createTtlCache({ ttlMs: publicSearchCacheTtlMs, maxSize: 100 });
  const detailCache = createTtlCache({
    ttlMs: detailCacheTtlMs,
    staleTtlMs: Number(detailStaleTtlMs || 0),
    maxSize: 100,
  });

  function parseSearchPageRoute(rawRoute) {
    const route = String(rawRoute || "").trim();
    if (!route.startsWith("/") || route.startsWith("//")) {
      return null;
    }

    try {
      const url = new URL(route, internalOrigin);
      return url.origin === internalOrigin && !url.hash ? url : null;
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
    const requestUrl = buildPublicSearchUrl(keyword, requestedPage, normalizedPublicSearchOrigin);
    const response = await fetchText(requestUrl, {
      timeoutMs: searchRequestTimeoutMs,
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

  async function fetchDetailBatch(batch) {
    const requestUrl = buildApiUrl(normalizedApiBaseUrl, {
      ac: "detail",
      ids: batch.join(","),
    });
    const response = await fetchText(requestUrl, {
      timeoutMs: detailRequestTimeoutMs,
    });
    assertResponseOrigin(response.finalUrl);
    const payload = parseApiPayload(response.body, normalizedProviderName);
    return payload.list;
  }

  // 批次之间没有依赖，串行等待只是把网络往返叠加起来：实测 24 个 id 分两批，
  // 串行 2760ms、并发 1166ms。上限设 3 是为了不把上游打限流。
  async function fetchDetailItems(vodIds) {
    const batches = [];
    for (let index = 0; index < vodIds.length; index += DYTT_DETAIL_BATCH_SIZE) {
      batches.push(vodIds.slice(index, index + DYTT_DETAIL_BATCH_SIZE));
    }
    if (batches.length === 0) {
      return [];
    }

    const collected = new Array(batches.length);
    let nextIndex = 0;
    async function worker() {
      while (nextIndex < batches.length) {
        const index = nextIndex;
        nextIndex += 1;
        collected[index] = await fetchDetailBatch(batches[index]);
      }
    }
    // 必须 allSettled：worker 是并发跑的，某个批次先失败时其余 worker 仍在
    // 飞行中，直接 Promise.all 会把它们的拒绝留给全局，成为未处理的 rejection。
    const outcomes = await Promise.allSettled(
      Array.from(
        { length: Math.min(DYTT_DETAIL_BATCH_CONCURRENCY, batches.length) },
        () => worker(),
      ),
    );
    const failure = outcomes.find((outcome) => outcome.status === "rejected");
    if (failure) {
      throw failure.reason;
    }

    // 按原批次顺序拼接，保证结果顺序与单个请求一致（调用方靠 vod_id 建索引，
    // 但顺序稳定让日志和测试输出可预期）。
    return collected.flat();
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
      // 详情补全失败时仍返回已有的采集列表结果。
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

    const cacheKey = `${normalizedKeyword}\n${requestedPage}`;
    // 降级产生的「无结果」不是真实答案，不能按正常 TTL 缓存，否则公开站恢复后
    // 用户还要继续看 5 分钟的空列表。
    let publicSearchDegraded = false;
    const result = await searchCache.remember(cacheKey, async () => {
      const requestUrl = buildApiUrl(normalizedApiBaseUrl, {
        ac: "list",
        wd: normalizedKeyword,
        pg: requestedPage,
      });
      const response = await fetchText(requestUrl, {
        timeoutMs: searchRequestTimeoutMs,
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
        // 公开站是采集 API 之外的补充索引，不是主数据源：它失败时这一页仍然是
        // 「查无结果」，而不是「整个片源不可用」。若不在这里兜住，异常会一路
        // 冒到 vod-source-manager 把片源标记为 rejected，单源部署下用户看到
        // 的就是「所有片源搜索失败」——一次被 Cloudflare 拦的人机验证会把
        // 正常搜索变成全站故障。
        const publicPage = await searchPublicCatalog(normalizedKeyword, requestedPage)
          .catch((error) => {
            publicSearchDegraded = true;
            logger.warn(
              `${normalizedProviderName}公开搜索失败，已按无结果处理：${error?.message || error}`,
            );
            return null;
          });
        if (publicPage && publicPage.results.length > 0) {
          publicSearchHit = true;
          searchPage.results = publicPage.results;
          searchPage.pagination = buildSearchPagination(
            normalizedKeyword,
            publicPage.currentPage,
            publicPage.totalPages,
            providerId,
          );
        }
        if (publicPage && publicPage.titleMisses > 0) {
          // 详情链接解析出来了却取不到标题，几乎只可能是官网模板改了。
          // 这类失败必须留痕，否则表现为「演员搜索突然什么都搜不到」。
          logger.warn(
            `${normalizedProviderName}公开搜索有 ${publicPage.titleMisses} 条结果无法解析标题，官网页面结构可能已变更`,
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

    if (publicSearchDegraded) {
      searchCache.remove(cacheKey);
    }
    return result;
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
      mediaUrl: isHlsUrl(episode.url) ? episode.url : "",
      url: episode.url,
      resolved: true,
    }));

    return {
      dramaName,
      detailUrl,
      cover: detail.cover,
      sources: detail.sources.map((item) => ({
        sourceId: item.sourceId,
        sourceName: item.sourceName,
        count: item.count,
      })),
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      episodePanelTitle: `${dramaName} · ${source.sourceName}`,
      episodeCountText: `共 ${episodes.length} 集`,
      episodes,
    };
  }

  return {
    getDetail,
    importSource,
    ownsDetailUrl,
    ownsSearchPageUrl,
    search,
  };
}

module.exports = {
  createVodApiService,
  parseVodSources,
};
