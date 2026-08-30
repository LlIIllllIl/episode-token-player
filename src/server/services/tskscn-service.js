"use strict";

const { createTtlCache } = require("./ttl-cache");
const {
  absoluteUrl,
  assertSameOriginPath,
  getAttr,
  normalizeDramaName,
  stripTags,
} = require("../utils/html");

function buildSearchUrl(keyword, searchOrigin, page = 1) {
  const wd = encodeURIComponent(keyword.trim());
  const normalizedPage = normalizePageNumber(page);
  const route = normalizedPage === 1 ? "-------------" : `----------${normalizedPage}---`;
  return `${searchOrigin}/mobile/search/${route}.html?wd=${wd}&submit=`;
}

const SEARCH_PAGE_PATH_PATTERN = /^\/mobile\/search\/[^/]*\.html$/;

// 导航信息只在会话内复用（Referer + 亲和出口），过期即失去意义；封顶防慢泄漏。
const DETAIL_NAVIGATION_LIMIT = 400;
const PLAY_NAVIGATION_LIMIT = 3000;

function createBoundedMap(limit) {
  const map = new Map();

  return {
    get(key) {
      return map.get(key);
    },
    set(key, value) {
      if (!map.has(key) && map.size >= limit) {
        map.delete(map.keys().next().value);
      }
      map.set(key, value);
    },
  };
}

function normalizePageNumber(value, fallback = 1) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function toSearchPageUrl(rawUrl, searchOrigin) {
  try {
    const url = new URL(absoluteUrl(rawUrl, searchOrigin));
    const origin = new URL(searchOrigin).origin;

    if (url.origin !== origin || !SEARCH_PAGE_PATH_PATTERN.test(url.pathname)) {
      return "";
    }

    return url.toString();
  } catch {
    return "";
  }
}

function parseSearchResults(html, searchOrigin) {
  const blocks = String(html || "")
    .split(/<div\s+class=["']hl-item-div["'][^>]*>/i)
    .slice(1)
    .map((part) => "<div class=\"hl-item-div\">" + part.split(/<div\s+class=["']hl-rb-head|<footer|<div\s+class=["']hl-page/i)[0]);
  const seen = new Set();
  const results = [];

  for (const block of blocks) {
    const titleLink =
      block.match(/<div[^>]*class=["'][^"']*hl-item-title[^"']*["'][\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>/i) ||
      block.match(/<a\b([^>]*href=["'][^"']*\/mobile\/ob\/\d+\.html[^"']*["'][^>]*)>([\s\S]*?)<\/a>/i);

    if (!titleLink) {
      continue;
    }

    const detailUrl = absoluteUrl(getAttr(titleLink[1], "href"), searchOrigin);

    if (seen.has(detailUrl) || !/\/mobile\/ob\/\d+\.html$/.test(new URL(detailUrl).pathname)) {
      continue;
    }

    seen.add(detailUrl);

    const thumb = block.match(/<a\b[^>]*class=["'][^"']*hl-item-thumb[^"']*["'][^>]*>/i)?.[0] || "";
    const cover = getAttr(thumb, "data-original") || getAttr(thumb, "data-src");
    const subtitles = Array.from(block.matchAll(/<p[^>]*class=["'][^"']*hl-item-sub[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi)).map(
      (match) => stripTags(match[1]),
    );

    results.push({
      title: normalizeDramaName(stripTags(titleLink[2]) || getAttr(titleLink[1], "title")),
      detailUrl,
      cover: cover ? absoluteUrl(cover, searchOrigin) : "",
      remark: stripTags(block.match(/<span[^>]*class=["'][^"']*remarks[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || ""),
      meta: subtitles[0] || "",
      actors: subtitles[1] || "",
      desc: subtitles[2] || subtitles[1] || "",
    });
  }

  return results;
}

function parseSearchPagination(html, searchOrigin, requestedPage = 1) {
  const source = String(html || "");
  const paginationStart = source.search(/<[^>]+class=["'][^"']*hl-page[^"']*["'][^>]*>/i);

  if (paginationStart < 0) {
    return {
      currentPage: normalizePageNumber(requestedPage),
      totalPages: normalizePageNumber(requestedPage),
      previous: null,
      next: null,
      pages: [],
    };
  }

  const section = source.slice(paginationStart, source.search(/<footer\b/i) > paginationStart ? source.search(/<footer\b/i) : undefined);
  const activeMatch =
    section.match(/<(?:li|a|span)\b[^>]*class=["'][^"']*(?:active|current)[^"']*["'][^>]*>([\s\S]*?)<\/(?:li|a|span)>/i) ||
    section.match(/<a\b[^>]*aria-current=["']page["'][^>]*>([\s\S]*?)<\/a>/i);
  const activeText = stripTags(activeMatch?.[1] || "");
  const activePage = /^\d+$/.test(activeText) ? Number(activeText) : normalizePageNumber(requestedPage);
  const pageLinks = new Map();
  let previous = null;
  let next = null;

  for (const match of section.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = match[1];
    const url = toSearchPageUrl(getAttr(attrs, "href"), searchOrigin);

    if (!url) {
      continue;
    }

    const text = stripTags(match[2]);
    const accessibleLabel = [
      text,
      getAttr(attrs, "title"),
      getAttr(attrs, "aria-label"),
      getAttr(attrs, "rel"),
      getAttr(attrs, "class"),
    ].join(" ");

    if (/^\d+$/.test(text)) {
      const page = Number(text);
      if (page > 0) {
        pageLinks.set(page, { page, url, current: page === activePage });
      }
    }

    if (/(?:上一页|上页|prev|previous|^[‹«]$)/i.test(accessibleLabel)) {
      previous = { page: Math.max(1, activePage - 1), url };
    }

    if (/(?:下一页|下页|next|^[›»]$)/i.test(accessibleLabel)) {
      next = { page: activePage + 1, url };
    }
  }

  if (!pageLinks.has(activePage)) {
    pageLinks.set(activePage, { page: activePage, url: "", current: true });
  }

  const pages = Array.from(pageLinks.values()).sort((a, b) => a.page - b.page);
  previous ||= pages.find((item) => item.page === activePage - 1) || null;
  next ||= pages.find((item) => item.page === activePage + 1) || null;

  const totalMatch = stripTags(section).match(/(?:共\s*)?(\d+)\s*页/i);
  const totalPages = Math.max(
    activePage,
    totalMatch ? Number(totalMatch[1]) : 0,
    ...pages.map((item) => item.page),
  );

  return {
    currentPage: activePage,
    totalPages,
    previous,
    next,
    pages,
  };
}

function parseSearchPage(html, searchOrigin, requestedPage = 1) {
  return {
    results: parseSearchResults(html, searchOrigin),
    pagination: parseSearchPagination(html, searchOrigin, requestedPage),
  };
}

function parseDramaName(html) {
  const source = String(html || "");
  const candidates = [
    source.match(/片名[：:]\s*([^<\n]+)/i)?.[1],
    source.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1],
    source.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1],
  ];

  for (const candidate of candidates) {
    const dramaName = normalizeDramaName(candidate);
    if (dramaName) {
      return dramaName;
    }
  }

  return "搜索导入剧集";
}

function parseDetailSources(html, detailUrl) {
  const detail = new URL(detailUrl);
  const sourceOrder = [];
  const groups = new Map();
  let defaultSourceId = "";
  const linkPattern = /<a\b([^>]*href=["'][^"']*\/mobile\/play\/(\d+)-(\d+)-(\d+)\.html[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;

  for (const match of String(html || "").matchAll(linkPattern)) {
    const [, attrs, vodId, sourceId, episodeNo, inner] = match;
    const title = stripTags(inner);

    if (title === "立即播放") {
      defaultSourceId ||= String(sourceId);
      continue;
    }

    if (!title) {
      continue;
    }

    const href = absoluteUrl(getAttr(attrs, "href"), detail.toString());
    const key = String(sourceId);

    if (!groups.has(key)) {
      groups.set(key, {
        sourceId: key,
        sourceName: `播放${key}`,
        vodId,
        episodes: [],
      });
      sourceOrder.push(key);
    }

    const group = groups.get(key);
    const episodeNumber = Number(episodeNo);

    if (!group.episodes.some((item) => item.playUrl === href)) {
      group.episodes.push({
        number: episodeNumber,
        title,
        playUrl: href,
      });
    }
  }

  if (defaultSourceId && groups.has(defaultSourceId)) {
    sourceOrder.splice(sourceOrder.indexOf(defaultSourceId), 1);
    sourceOrder.unshift(defaultSourceId);
  }

  return sourceOrder.map((key) => {
    const group = groups.get(key);
    group.episodes.sort((a, b) => a.number - b.number);
    group.count = group.episodes.length;
    return group;
  });
}

function parsePlayerData(html) {
  const match = String(html || "").match(/var\s+player_aaaa\s*=\s*(\{[\s\S]*?\})\s*(?:<\/script>|;)/i);

  if (!match) {
    return null;
  }

  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function buildPlayableUrl(mediaUrl, defaultParsePlayer) {
  if (!mediaUrl) {
    return "";
  }

  if (/\.m3u8(?:$|\?)/i.test(mediaUrl)) {
    return `${defaultParsePlayer}${encodeURIComponent(mediaUrl)}&autoplay=1`;
  }

  return mediaUrl;
}

function buildDetailRefererFromPlayUrl(playUrl) {
  const parsed = new URL(playUrl);
  const vodId = parsed.pathname.match(/^\/mobile\/play\/(\d+)-\d+-\d+\.html$/)?.[1];

  if (!vodId) {
    return "";
  }

  return new URL(`/mobile/ob/${vodId}.html`, parsed.origin).toString();
}

function createTskscnService({
  searchOrigin,
  defaultParsePlayer,
  fetchText,
  searchRequestTimeoutMs,
  searchRetryLimit,
  searchCacheTtlMs,
  detailCacheTtlMs,
  detailStaleTtlMs,
  detailRequestTimeoutMs,
  detailRetryLimit,
  resolveCacheTtlMs,
  resolveRequestTimeoutMs,
  resolveRetryLimit,
}) {
  const searchCache = createTtlCache({ ttlMs: searchCacheTtlMs, maxSize: 100 });
  const detailCache = createTtlCache({
    ttlMs: detailCacheTtlMs,
    // 剧集目录几乎不变：过期后先回旧值再后台刷新，避免用户等待全量重取。
    staleTtlMs: Number(detailStaleTtlMs || 0),
    maxSize: 80,
  });
  const resolveCache = createTtlCache({ ttlMs: resolveCacheTtlMs, maxSize: 600 });
  const originReferer = `${searchOrigin}/`;
  const detailNavigations = createBoundedMap(DETAIL_NAVIGATION_LIMIT);
  const playNavigations = createBoundedMap(PLAY_NAVIGATION_LIMIT);

  function assertTskscnUrl(rawUrl, allowedPathPattern) {
    return assertSameOriginPath(rawUrl, searchOrigin, allowedPathPattern);
  }

  function rememberDetailNavigations(searchUrl, upstreamProxy, results) {
    for (const result of results) {
      if (result.detailUrl) {
        detailNavigations.set(result.detailUrl, {
          referer: searchUrl,
          upstreamProxy,
        });
      }
    }
  }

  function rememberPlayNavigations(detailUrl, upstreamProxy, sources) {
    for (const source of sources) {
      for (const episode of source.episodes) {
        playNavigations.set(episode.playUrl, {
          referer: detailUrl,
          upstreamProxy,
        });
      }
    }
  }

  async function search(keyword, options = {}) {
    const normalizedKeyword = keyword.trim();
    const requestedPage = normalizePageNumber(options.page);
    const firstPageUrl = buildSearchUrl(normalizedKeyword, searchOrigin);
    const searchUrl = options.pageUrl
      ? assertTskscnUrl(options.pageUrl, SEARCH_PAGE_PATH_PATTERN)
      : buildSearchUrl(normalizedKeyword, searchOrigin, requestedPage);
    const linkedKeyword = new URL(searchUrl).searchParams.get("wd");

    if (linkedKeyword && linkedKeyword.trim() !== normalizedKeyword) {
      throw new Error("分页链接与搜索关键词不匹配");
    }

    return searchCache.remember(`${normalizedKeyword}\n${searchUrl}`, async () => {
      const { body, finalUrl, upstreamProxy } = await fetchText(searchUrl, {
        referer: options.pageUrl ? firstPageUrl : originReferer,
        timeoutMs: searchRequestTimeoutMs,
        attempts: Math.max(0, Number(searchRetryLimit || 0)),
      });
      const page = parseSearchPage(body, searchOrigin, requestedPage);

      rememberDetailNavigations(finalUrl || searchUrl, upstreamProxy, page.results);

      return {
        keyword: normalizedKeyword,
        searchUrl: finalUrl || searchUrl,
        ...page,
      };
    });
  }

  async function loadDetail(detailUrl) {
    return detailCache.remember(detailUrl, async () => {
      const navigation = detailNavigations.get(detailUrl);
      const { body, upstreamProxy } = await fetchText(detailUrl, {
        referer: navigation?.referer || originReferer,
        preferredProxy: navigation?.upstreamProxy || "",
        timeoutMs: detailRequestTimeoutMs,
        attempts: Math.max(0, Number(detailRetryLimit || 0)),
      });
      const sources = parseDetailSources(body, detailUrl);

      rememberPlayNavigations(detailUrl, upstreamProxy, sources);

      return {
        dramaName: parseDramaName(body),
        detailUrl,
        sources,
        upstreamProxy,
      };
    });
  }

  async function getDetail(rawDetailUrl) {
    const detailUrl = assertTskscnUrl(rawDetailUrl, /^\/mobile\/ob\/\d+\.html$/);
    const { upstreamProxy, ...detail } = await loadDetail(detailUrl);
    return detail;
  }

  async function resolveEpisode(rawPlayUrl) {
    const playUrl = assertTskscnUrl(rawPlayUrl, /^\/mobile\/play\/\d+-\d+-\d+\.html$/);

    return resolveCache.remember(playUrl, async () => {
      const navigation = playNavigations.get(playUrl);
      const playPage = await fetchText(playUrl, {
        // 服务重启后内存映射会丢失，因此必须能从播放 URL 稳定还原详情页 Referer。
        referer: navigation?.referer || buildDetailRefererFromPlayUrl(playUrl) || originReferer,
        preferredProxy: navigation?.upstreamProxy || "",
        timeoutMs: resolveRequestTimeoutMs,
        attempts: Math.max(0, Number(resolveRetryLimit || 0)),
      });
      const playerData = parsePlayerData(playPage.body);
      const mediaUrl = playerData && playerData.url ? playerData.url : "";
      const url = buildPlayableUrl(mediaUrl, defaultParsePlayer);

      if (!url) {
        throw new Error("没有解析到本集播放地址");
      }

      return {
        playUrl,
        mediaUrl,
        url,
        resolved: true,
      };
    });
  }

  async function importSource(rawDetailUrl, requestedSourceId, requestedDramaName = "") {
    const detailUrl = assertTskscnUrl(rawDetailUrl, /^\/mobile\/ob\/\d+\.html$/);
    const detail = await loadDetail(detailUrl);
    const preferredDramaName = normalizeDramaName(requestedDramaName);
    const dramaName = preferredDramaName && preferredDramaName.length <= 160
      ? preferredDramaName
      : detail.dramaName;
    const { sources } = detail;
    const source = sources.find((item) => item.sourceId === requestedSourceId) || sources[0];

    if (!source || source.episodes.length === 0) {
      throw new Error("没有解析到播放列表");
    }

    const episodes = source.episodes.map((episode) => ({
      number: episode.number,
      title: episode.title,
      playUrl: episode.playUrl,
      mediaUrl: "",
      url: "",
      resolved: false,
    }));

    return {
      dramaName,
      detailUrl,
      sources: sources.map((item) => ({
        sourceId: item.sourceId,
        sourceName: item.sourceName,
        count: item.count,
      })),
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      episodePanelTitle: `${dramaName} · ${source.sourceName}`,
      episodeCountText: `共 ${episodes.length} 集`,
      lazyResolve: true,
      episodes,
    };
  }

  return {
    getDetail,
    importSource,
    resolveEpisode,
    search,
  };
}

module.exports = {
  buildDetailRefererFromPlayUrl,
  createTskscnService,
  parseSearchPage,
};
