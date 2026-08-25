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
const { getLanUrls } = require("./utils/lan");

function createApp(config, dependencies = {}) {
  const upstreamFetcher = dependencies.upstreamFetcher || createUpstreamFetcher(config);
  const tskscnService = dependencies.tskscnService || createTskscnService({ ...config, fetchText: upstreamFetcher.fetchText });
  const hasAccessLogStore = Object.prototype.hasOwnProperty.call(dependencies, "accessLogStore");
  const needsDefaultAccessLogStore = config.accessLogEnabled && config.accessLogDbEnabled && !hasAccessLogStore;
  const needsMysqlPool = !dependencies.recentPlayStore
    || !dependencies.watchlistStore
    || !dependencies.announcementStore
    || !dependencies.chatUserMessageStore
    || needsDefaultAccessLogStore;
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
  const aiChatService = dependencies.aiChatService || createAiChatService(config, {
    searchDramas: (keyword) => tskscnService.search(keyword),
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
    tskscnService,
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

  // 预热在后台执行：失败只告警，不影响首个真实请求（会按需重建）。
  server.warmup = () => {
    if (typeof upstreamFetcher.warmup !== "function") {
      return Promise.resolve();
    }
    return upstreamFetcher.warmup();
  };

  let disposePromise = null;
  const dispose = () => {
    if (disposePromise) {
      return disposePromise;
    }

    if (typeof upstreamFetcher.close === "function") {
      upstreamFetcher.close();
    }
    disposePromise = Promise.resolve()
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
  };
  server.dispose = dispose;
  server.on("close", () => {
    void dispose();
  });

  return server;
}

async function startServer(server, config) {
  await server.initialize?.();
  void Promise.resolve(server.warmup?.()).catch((error) => {
    console.warn(`启动预热失败：${error.message}`);
  });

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
      console.log(`上游请求模式：${config.upstreamProxyRequired ? "代理池" : "直连"}`);
      console.log(`最近播放/待看清单：MySQL ${config.mysqlHost}:${config.mysqlPort}/${config.mysqlDatabase}`);
      resolve(server);
    });
  });
}

module.exports = {
  createApp,
  startServer,
};
