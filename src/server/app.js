"use strict";

const http = require("http");
const { createAccessLogger } = require("./http/access-logger");
const { createApiHandler } = require("./http/api-handler");
const { createStaticHandler } = require("./http/static-handler");
const { createAccessLogStore } = require("./services/access-log-store");
const { createAnnouncementStore } = require("./services/announcement-store");
const { createChatUserMessageStore } = require("./services/chat-user-message-store");
const { createMysqlPool } = require("./services/mysql-pool");
const { createRecentPlayStore } = require("./services/recent-play-store");
const { createWatchlistStore } = require("./services/watchlist-store");
const { createAiChatService } = require("./services/ai-chat-service");
const { createTskscnService } = require("./services/tskscn-service");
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
    transportMode: "direct",
    hedgeEnabled: false,
    hedgeDelayMs: config.upstreamHedgeDelayMs,
    hedgeMaxProxies: config.upstreamHedgeMaxProxies,
    publicSearchEnabled: config.dyttPublicSearchEnabled,
    publicSearchOrigin: config.dyttPublicSearchOrigin,
  };
}

function createApp(config, dependencies = {}) {
  const createFetcher = dependencies.createUpstreamFetcher || createUpstreamFetcher;
  const upstreamFetcher = dependencies.upstreamFetcher || createFetcher(config);
  const tskscnService = dependencies.tskscnService || createTskscnService({ ...config, fetchText: upstreamFetcher.fetchText });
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
    searchOrigin: config.searchOrigin,
  });
  const watchlistStore = dependencies.watchlistStore || createWatchlistStore({
    pool: mysqlPool,
    searchOrigin: config.searchOrigin,
  });
  const vodApiStore = dependencies.vodApiStore || (needsDefaultVodManager
    ? createVodApiStore({ pool: mysqlPool, defaultSource: createDefaultVodSource(config) })
    : null);
  const vodSourceManager = dependencies.vodSourceManager || (needsDefaultVodManager
    ? createVodSourceManager({
      store: vodApiStore,
      fallbackService: tskscnService,
      config,
      createFetcher,
    })
    : null);
  const catalogService = dependencies.catalogService || vodSourceManager;
  const aiChatService = dependencies.aiChatService || createAiChatService(config, {
    // 无 catalogService 时不注入 searchDramas，drama_search 工具随之不下发，
    // 而不是等模型调用时才在工具执行里炸。
    searchDramas: typeof catalogService?.search === "function"
      ? (keyword) => catalogService.search(keyword)
      : undefined,
  });
  const announcementStore = dependencies.announcementStore || createAnnouncementStore({ pool: mysqlPool });
  const chatUserMessageStore = dependencies.chatUserMessageStore || createChatUserMessageStore({ pool: mysqlPool });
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
    tskscnService: catalogService,
    vodSourceManager,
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

    upstreamFetcher.close?.();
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
    await recentPlayStore.initialize?.();
    await watchlistStore.initialize?.();
    await announcementStore.initialize?.();
    await chatUserMessageStore.initialize?.();
    await accessLogStore?.initialize?.();
    await upstreamFetcher.initialize?.();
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
      console.log(
        `上游请求模式：采集片源按各自配置，原片库${config.upstreamProxyRequired ? "使用代理池" : "直连"}`,
      );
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
