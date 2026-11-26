"use strict";

const { createUpstreamFetcher } = require("./upstream-fetcher");
const { createVodApiService } = require("./dytt-service");

function compareSources(left, right) {
  return left.priority - right.priority || left.sourceId.localeCompare(right.sourceId);
}

function createSourceFetcherConfig(config, source) {
  return {
    ...config,
    upstreamOrigin: new URL(source.apiBaseUrl).origin,
  };
}

const AGGREGATE_SEARCH_PATH = "/all/search";

function validationError(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function isAggregateSearchPageUrl(rawUrl) {
  try {
    const route = String(rawUrl || "").trim();
    if (!route.startsWith("/") || route.startsWith("//")) return false;
    const url = new URL(route, "http://aggregate.invalid");
    return url.origin === "http://aggregate.invalid"
      && !url.hash && url.pathname === AGGREGATE_SEARCH_PATH;
  } catch {
    return false;
  }
}

function buildAggregateSearchUrl(keyword, page) {
  const params = new URLSearchParams({
    wd: String(keyword || "").trim(),
    page: String(page),
  });
  return `${AGGREGATE_SEARCH_PATH}?${params.toString()}`;
}

function annotateSearchResult(result, source) {
  return {
    ...result,
    channelId: source.channelId,
    channelName: source.channelName,
    // sourceName 是搜索结果的展示字段；导入响应中的 sourceName 仍表示播放源名称。
    sourceName: source.channelName,
  };
}

function mergeSearchResults(resultGroups) {
  const seen = new Set();
  const titleRanks = new Map();
  const results = [];

  for (const group of resultGroups) {
    for (const result of Array.isArray(group?.results) ? group.results : []) {
      const channelId = String(result.channelId || "");
      const detailUrl = String(result.detailUrl || "");
      const identity = detailUrl || [result.title, result.meta, result.actors]
        .map((value) => String(value || ""))
        .join("\n");
      const key = `${channelId}\n${identity}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const titleKey = String(result.title || "")
        .trim()
        .normalize("NFKC")
        .toLocaleLowerCase("zh-CN");
      if (!titleRanks.has(titleKey)) {
        titleRanks.set(titleKey, titleRanks.size);
      }
      results.push({
        result,
        index: results.length,
        titleRank: titleRanks.get(titleKey),
      });
    }
  }

  return results
    .sort((left, right) => {
      if (left.titleRank !== right.titleRank) {
        return left.titleRank - right.titleRank;
      }

      const channelOrder = String(left.result.channelName || "").localeCompare(
        String(right.result.channelName || ""),
        "zh-CN",
        { sensitivity: "base" },
      );
      if (channelOrder !== 0) {
        return channelOrder;
      }

      const channelIdOrder = String(left.result.channelId || "").localeCompare(
        String(right.result.channelId || ""),
      );
      if (channelIdOrder !== 0) {
        return channelIdOrder;
      }

      const detailUrlOrder = String(left.result.detailUrl || "").localeCompare(
        String(right.result.detailUrl || ""),
      );
      return detailUrlOrder || left.index - right.index;
    })
    .map(({ result }) => result);
}

function buildAggregatePagination(keyword, requestedPage, paginations) {
  const currentPage = Math.max(1, Number(requestedPage) || 1);
  const totalPages = Math.max(
    currentPage,
    ...paginations.map((pagination) => Number(pagination?.totalPages) || 1),
  );
  const pageNumbers = new Set([1, totalPages]);
  for (
    let page = Math.max(1, currentPage - 2);
    page <= Math.min(totalPages, currentPage + 2);
    page += 1
  ) {
    pageNumbers.add(page);
  }
  const pages = Array.from(pageNumbers)
    .sort((left, right) => left - right)
    .map((page) => ({
      page,
      url: page === currentPage ? "" : buildAggregateSearchUrl(keyword, page),
      current: page === currentPage,
    }));

  return {
    currentPage,
    totalPages,
    previous: currentPage > 1
      ? { page: currentPage - 1, url: buildAggregateSearchUrl(keyword, currentPage - 1) }
      : null,
    next: currentPage < totalPages
      ? { page: currentPage + 1, url: buildAggregateSearchUrl(keyword, currentPage + 1) }
      : null,
    pages,
  };
}

function createVodSourceManager({
  store,
  config,
  createFetcher = createUpstreamFetcher,
  createService = createVodApiService,
  logger = console,
}) {
  if (!store) {
    throw new Error("VOD source manager requires a store");
  }

  let currentSnapshot = { runtimes: Object.freeze([]), readers: 0, retired: false };
  let mutationQueue = Promise.resolve();
  let closed = false;
  const pendingDisposals = new Set();

  function createRuntime(source) {
    const fetcher = createFetcher(createSourceFetcherConfig(config, source));
    try {
      const service = createService({
        providerId: source.sourceId,
        providerName: source.name,
        apiBaseUrl: source.apiBaseUrl,
        publicSearchEnabled: source.publicSearchEnabled,
        publicSearchOrigin: source.publicSearchOrigin,
        publicSearchCacheTtlMs: config.dyttPublicSearchCacheTtlMs,
        fetchText: fetcher.fetchText,
        searchRequestTimeoutMs: config.searchRequestTimeoutMs,
        searchCacheTtlMs: config.searchCacheTtlMs,
        detailRequestTimeoutMs: config.detailRequestTimeoutMs,
        detailCacheTtlMs: config.detailCacheTtlMs,
        detailStaleTtlMs: config.detailStaleTtlMs,
        // 片源内部只降级、不抛错的失败（如公开站被打人机验证）走这里上报，
        // 与片源级的搜索结果日志共用同一个 logger。
        logger,
      });
      return Object.freeze({ config: Object.freeze({ ...source }), fetcher, service });
    } catch (error) {
      fetcher.close?.();
      throw error;
    }
  }

  function createSnapshot(sources) {
    const runtimes = [];
    try {
      for (const source of [...sources].sort(compareSources)) {
        runtimes.push(createRuntime(source));
      }
      return { runtimes: Object.freeze(runtimes), readers: 0, retired: false };
    } catch (error) {
      for (const runtime of runtimes) {
        runtime.fetcher.close?.();
      }
      throw error;
    }
  }

  function disposeSnapshot(snapshot) {
    if (!snapshot.retired) {
      return Promise.resolve();
    }

    if (!snapshot.disposalPromise) {
      snapshot.disposalPromise = new Promise((resolve, reject) => {
        snapshot.resolveDisposal = resolve;
        snapshot.rejectDisposal = reject;
      });
      pendingDisposals.add(snapshot.disposalPromise);
      const forget = () => pendingDisposals.delete(snapshot.disposalPromise);
      snapshot.disposalPromise.then(forget, forget);
    }

    if (snapshot.readers === 0 && !snapshot.disposalStarted) {
      snapshot.disposalStarted = true;
      Promise.resolve()
        .then(() => {
          for (const runtime of snapshot.runtimes) {
            runtime.fetcher.close?.();
          }
        })
        .then(snapshot.resolveDisposal, snapshot.rejectDisposal);
    }
    return snapshot.disposalPromise;
  }

  function swapSnapshot(nextSnapshot) {
    const previousSnapshot = currentSnapshot;
    currentSnapshot = nextSnapshot;
    previousSnapshot.retired = true;
    const disposalPromise = disposeSnapshot(previousSnapshot);
    void disposalPromise.catch(() => {});
    return disposalPromise;
  }

  async function withSnapshot(operation) {
    const snapshot = currentSnapshot;
    snapshot.readers += 1;
    try {
      return await operation(snapshot.runtimes);
    } finally {
      snapshot.readers -= 1;
      void disposeSnapshot(snapshot);
    }
  }

  async function reload() {
    const sources = await store.list();
    const nextSnapshot = createSnapshot(sources);
    swapSnapshot(nextSnapshot);
    return sources;
  }

  function enqueueMutation(operation) {
    if (closed) {
      return Promise.reject(new Error("VOD 片源管理器已关闭"));
    }
    const task = mutationQueue.then(operation, operation);
    mutationQueue = task.catch(() => {});
    return task;
  }

  function findOwner(runtimes, predicate) {
    return runtimes.find((runtime) => predicate(runtime.service));
  }

  async function search(keyword, options = {}) {
    return withSnapshot(async (runtimes) => {
      if (options.pageUrl && isAggregateSearchPageUrl(options.pageUrl)) {
        const pageUrl = new URL(options.pageUrl.trim(), "http://aggregate.invalid");
        const expectedPage = Number.isSafeInteger(options.page) && options.page > 0 ? options.page : 1;
        if (pageUrl.searchParams.get("wd") !== String(keyword || "").trim()
          || pageUrl.searchParams.get("page") !== String(expectedPage)) {
          throw validationError("分页链接与搜索条件不匹配");
        }
      }
      if (options.pageUrl && !isAggregateSearchPageUrl(options.pageUrl)) {
        const owner = findOwner(
          runtimes,
          (service) => service.ownsSearchPageUrl?.(options.pageUrl),
        );
        if (!owner?.config.enabled) {
          throw validationError("不支持的分页链接");
        }
        const result = await owner.service.search(keyword, options);
        return {
          ...result,
          results: (Array.isArray(result.results) ? result.results : [])
            .map((item) => annotateSearchResult(item, {
              channelId: owner.config.sourceId, channelName: owner.config.name,
            })),
        };
      }

      const enabledRuntimes = runtimes.filter((runtime) => runtime.config.enabled);
      const searches = enabledRuntimes.map((runtime) => ({
        source: { channelId: runtime.config.sourceId, channelName: runtime.config.name },
        search: Promise.resolve().then(() => runtime.service.search(keyword, {
          ...options,
          pageUrl: "",
        })),
      }));
      const settled = await Promise.allSettled(searches.map((item) => item.search));
      const resultGroups = [];
      const paginations = [];
      let rejectedCount = 0;

      settled.forEach((outcome, index) => {
        const source = searches[index].source;
        if (outcome.status === "rejected") {
          rejectedCount += 1;
          logger.warn(
            `${source.channelName}搜索失败，已跳过该片源：${outcome.reason?.message || outcome.reason}`,
          );
          return;
        }
        const result = outcome.value || {};
        resultGroups.push({
          ...result,
          results: (Array.isArray(result.results) ? result.results : [])
            .map((item) => annotateSearchResult(item, source)),
        });
        paginations.push(result.pagination);
      });

      if (resultGroups.length === 0) {
        throw new Error(rejectedCount > 0 ? "所有片源搜索失败" : "没有可用片源");
      }

      const requestedPage = Number.isSafeInteger(options.page) && options.page > 0
        ? options.page
        : 1;
      return {
        keyword: String(keyword || "").trim(),
        searchUrl: buildAggregateSearchUrl(keyword, requestedPage),
        results: mergeSearchResults(resultGroups),
        pagination: buildAggregatePagination(keyword, requestedPage, paginations),
      };
    });
  }

  async function getDetail(detailUrl) {
    return withSnapshot(async (runtimes) => {
      const owner = findOwner(runtimes, (service) => service.ownsDetailUrl?.(detailUrl));
      if (!owner) throw validationError("详情链接不属于已配置的采集片源");
      return owner.service.getDetail(detailUrl);
    });
  }

  async function importSource(detailUrl, sourceId, dramaName) {
    return withSnapshot(async (runtimes) => {
      const owner = findOwner(runtimes, (service) => service.ownsDetailUrl?.(detailUrl));
      if (!owner) throw validationError("详情链接不属于已配置的采集片源");
      return owner.service.importSource(detailUrl, sourceId, dramaName);
    });
  }

  async function initialize() {
    await store.initialize?.();
    return enqueueMutation(reload);
  }

  async function listSources() {
    return store.list();
  }

  async function upsertSource(source) {
    return enqueueMutation(async () => {
      const saved = await store.upsert(source);
      await reload();
      return saved;
    });
  }

  async function removeSource(sourceId) {
    return enqueueMutation(async () => {
      const removed = await store.remove(sourceId);
      if (removed) {
        await reload();
      }
      return removed;
    });
  }

  async function close() {
    if (closed) {
      await Promise.allSettled([...pendingDisposals]);
      return;
    }
    closed = true;
    await mutationQueue.catch(() => {});
    const currentDisposal = swapSnapshot({ runtimes: Object.freeze([]), readers: 0, retired: false });
    await currentDisposal.catch(() => {});
    await Promise.allSettled([...pendingDisposals]);
  }

  return {
    close,
    getDetail,
    importSource,
    initialize,
    listSources,
    removeSource,
    search,
    upsertSource,
  };
}

module.exports = {
  createSourceFetcherConfig,
  createVodSourceManager,
};
