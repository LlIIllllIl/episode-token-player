"use strict";

function createPreferredCatalogService({ primaryService, fallbackService, logger = console }) {
  if (!primaryService || !fallbackService) {
    throw new Error("preferred catalog service requires primary and fallback services");
  }

  async function search(keyword, options = {}) {
    if (options.pageUrl) {
      return primaryService.ownsSearchPageUrl?.(options.pageUrl)
        ? primaryService.search(keyword, options)
        : fallbackService.search(keyword, options);
    }

    try {
      const primaryResult = await primaryService.search(keyword, options);
      if (Array.isArray(primaryResult?.results) && primaryResult.results.length > 0) {
        return primaryResult;
      }
    } catch (error) {
      logger.warn(`DYTT 搜索失败，已回退原片库：${error.message}`);
    }

    return fallbackService.search(keyword, options);
  }

  function getDetail(detailUrl) {
    return primaryService.ownsDetailUrl?.(detailUrl)
      ? primaryService.getDetail(detailUrl)
      : fallbackService.getDetail(detailUrl);
  }

  function importSource(detailUrl, ...args) {
    return primaryService.ownsDetailUrl?.(detailUrl)
      ? primaryService.importSource(detailUrl, ...args)
      : fallbackService.importSource(detailUrl, ...args);
  }

  function resolveEpisode(playUrl) {
    return primaryService.ownsPlayUrl?.(playUrl)
      ? primaryService.resolveEpisode(playUrl)
      : fallbackService.resolveEpisode(playUrl);
  }

  return {
    getDetail,
    importSource,
    resolveEpisode,
    search,
  };
}

module.exports = {
  createPreferredCatalogService,
};
