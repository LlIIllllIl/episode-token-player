"use strict";

const http = require("http");
const { createAccessLogger } = require("./http/access-logger");
const { createApiHandler } = require("./http/api-handler");
const { createStaticHandler } = require("./http/static-handler");
const { createAccessLogStore } = require("./services/access-log-store");
const { createAnnouncementStore } = require("./services/announcement-store");
const { createChatUserMessageStore } = require("./services/chat-user-message-store");
const { createIdolStore } = require("./services/idol-store");
const { createIdolFeedStore } = require("./services/idol-feed-store");
const { createIdolFeedMediaProxyService } = require("./services/idol-feed-media-proxy");
const { createIdolFeedVideoProxyService } = require("./services/idol-feed-video-proxy");
const { createIdolFeedSyncService } = require("./services/idol-feed-sync");
const { createMysqlPool } = require("./services/mysql-pool");
const { createRecentPlayStore } = require("./services/recent-play-store");
const { createSourceQualityTracker } = require("./services/source-quality-tracker");
const { createWatchlistStore } = require("./services/watchlist-store");
const { createAiChatService } = require("./services/ai-chat-service");
const { createUpstreamFetcher } = require("./services/upstream-fetcher");
const { createVodApiStore } = require("./services/vod-api-store");
const { createVodSourceManager } = require("./services/vod-source-manager");
const { getLanUrls } = require("./utils/lan");

function createDefaultVodSource(config) {
  return {
    sourceId: "dytt",
    name: "电影天堂",
    apiBaseUrl: config.dyttApiBaseUrl,
    enabled: true,
    priority: 10,
    publicSearchEnabled: config.dyttPublicSearchEnabled,
    publicSearchOrigin: config.dyttPublicSearchOrigin,
  };
}

function createApp(config, dependencies = {}) {
  const createFetcher = dependencies.createUpstreamFetcher || createUpstreamFetcher;
  const hasAccessLogStore = Object.prototype.hasOwnProperty.call(dependencies, "accessLogStore");
  const needsDefaultAccessLogStore = config.accessLogEnabled && config.accessLogDbEnabled && !hasAccessLogStore;
  const needsDefaultVodManager = !dependencies.catalogService && !dependencies.vodSourceManager;
  const needsMysqlPool = !dependencies.recentPlayStore
    || !dependencies.watchlistStore
    || !dependencies.announcementStore
    || !dependencies.chatUserMessageStore
    || needsDefaultAccessLogStore
    || (needsDefaultVodManager && !dependencies.vodApiStore);
  const mysqlPool = dependencies.mysqlPool || (needsMysqlPool ? createMysqlPool(config) : null);
  const ownsMysqlPool = Boolean(mysqlPool && !dependencies.mysqlPool);
  const recentPlayStore = dependencies.recentPlayStore || createRecentPlayStore({
    pool: mysqlPool,
  });
  const watchlistStore = dependencies.watchlistStore || createWatchlistStore({
    pool: mysqlPool,
  });
  const vodApiStore = dependencies.vodApiStore || (needsDefaultVodManager
    ? createVodApiStore({ pool: mysqlPool, defaultSource: createDefaultVodSource(config) })
    : null);
  const vodSourceManager = dependencies.vodSourceManager || (needsDefaultVodManager
    ? createVodSourceManager({
      store: vodApiStore,
      config,
      createFetcher,
    })
    : null);
  const rawCatalogService = dependencies.catalogService || vodSourceManager;
  const sourceQualityTracker = dependencies.sourceQualityTracker || (mysqlPool && createSourceQualityTracker({
    pool: mysqlPool,
    getDetail: (url) => rawCatalogService.getDetail(url),
  }));
  const catalogService = sourceQualityTracker?.wrapCatalogService(rawCatalogService) || rawCatalogService;
  const aiChatService = dependencies.aiChatService || createAiChatService(config, {
    // 无 catalogService 时不注入 searchDramas，drama_search 工具随之不下发，
    // 而不是等模型调用时才在工具执行里炸。
    searchDramas: typeof catalogService?.search === "function"
      ? (keyword) => catalogService.search(keyword)
      : undefined,
  });
  const announcementStore = dependencies.announcementStore || createAnnouncementStore({ pool: mysqlPool });
  const chatUserMessageStore = dependencies.chatUserMessageStore || createChatUserMessageStore({ pool: mysqlPool });
  // 保留了可注入空实现的入口：无 MySQL 的单元测试不会因为多偶像模块而被迫连库。
  const idolStore = dependencies.idolStore
    || (mysqlPool ? createIdolStore({ pool: mysqlPool }) : null);
  const idolFeedStore = dependencies.idolFeedStore
    || (mysqlPool ? createIdolFeedStore({
      pool: mysqlPool,
      // 无 config 的单元测试保持默认严格 SSRF 防护。
      allowedPrivateHosts: config.idolFeedAllowedPrivateHosts,
    }) : null);
  const idolFeedSyncService = dependencies.idolFeedSyncService
    || (idolFeedStore ? createIdolFeedSyncService({ store: idolFeedStore, config }) : null);
  // 图床防盗链需要服务端代取；签名密钥从 PLAYER_TOKEN 派生，不把口令写进图片 URL。
  const idolFeedMediaProxyService = dependencies.idolFeedMediaProxyService
    || (config.playerToken
      ? createIdolFeedMediaProxyService({
        secret: config.playerToken,
        diskCacheDir: config.idolFeedMediaCacheDir,
        diskCacheMaxBytes: config.idolFeedMediaCacheMaxBytes,
        diskCacheTtlMs: config.idolFeedMediaCacheTtlMs,
      })
      : null);
  const idolFeedVideoProxyService = dependencies.idolFeedVideoProxyService
    || (idolFeedStore && config.playerToken
      ? createIdolFeedVideoProxyService({
        store: idolFeedStore,
        secret: config.playerToken,
        config,
      })
      : null);
  const accessLogStore = hasAccessLogStore
    ? dependencies.accessLogStore
    : (needsDefaultAccessLogStore ? createAccessLogStore({ pool: mysqlPool }) : null);
  const logAccess = createAccessLogger(config, { accessLogStore });
  const handleApi = createApiHandler({
    config,
    recentPlayStore,
    watchlistStore,
    announcementStore,
    chatUserMessageStore,
    aiChatService,
    catalogService,
    vodSourceManager,
    sourceQualityTracker,
    idolStore,
    idolFeedStore,
    idolFeedSyncService,
    idolFeedMediaProxyService,
    idolFeedVideoProxyService,
  });
  const sendStatic = createStaticHandler(config);

  const server = http.createServer((req, res) => {
    logAccess(req, res);

    if (req.url.startsWith("/api/")) {
      handleApi(req, res);
      return;
    }

    sendStatic(req, res);
  });
  // 收紧空闲/慢请求上限，降低直连暴露时的 slowloris 风险；Nginx 后同样无害。
  server.headersTimeout = 20000;
  server.requestTimeout = 120000;
  server.keepAliveTimeout = 15000;

  let disposePromise = null;
  const dispose = () => {
    if (disposePromise) {
      return disposePromise;
    }

    disposePromise = Promise.resolve()
      .then(() => vodSourceManager?.close?.())
      .catch((error) => {
        console.warn(`关闭 VOD 片源管理器失败：${error.message}`);
      })
      .then(() => accessLogStore?.flush?.())
      .catch((error) => {
        console.warn(`排空访问日志失败：${error.message}`);
      })
      .then(() => (ownsMysqlPool ? mysqlPool.end() : undefined))
      .catch((error) => {
        console.error(`关闭 MySQL 连接池失败：${error.message}`);
      });
    return disposePromise;
  };

  server.initialize = async () => {
    await sourceQualityTracker?.initialize?.();
    await recentPlayStore.initialize?.();
    await watchlistStore.initialize?.();
    await announcementStore.initialize?.();
    await chatUserMessageStore.initialize?.();
    await idolStore?.initialize?.();
    await idolFeedStore?.initialize?.();
    await accessLogStore?.initialize?.();
    await vodSourceManager?.initialize?.();
  };
  server.dispose = dispose;
  server.on("close", () => {
    void dispose();
  });

  return server;
}

async function startServer(server, config) {
  await server.initialize?.();

  return new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once("error", onError);
    server.listen(config.port, config.host, () => {
      server.removeListener("error", onError);
      const localUrl = `http://127.0.0.1:${config.port}`;
      console.log(`播放器服务已启动：${localUrl}`);

      if (config.host === "0.0.0.0" || config.host === "::") {
        const lanUrls = getLanUrls(config.port);
        if (lanUrls.length > 0) {
          console.log(`局域网访问地址：${lanUrls.join("  ")}`);
        }
      } else {
        console.log(`当前只监听 ${config.host}，局域网访问请用 HOST=0.0.0.0 启动。`);
      }

      console.log("视频流量说明：本服务不代理视频，浏览器会直连第三方播放 URL。");
      console.log("上游请求模式：所有采集片源统一直连。");
      console.log(`最近播放/待看清单：MySQL ${config.mysqlHost}:${config.mysqlPort}/${config.mysqlDatabase}`);
      resolve(server);
    });
  });
}

module.exports = {
  createDefaultVodSource,
  createApp,
  startServer,
};
